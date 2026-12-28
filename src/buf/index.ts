import { readFileSync } from "node:fs";
import { join, posix } from "node:path";

import {
  DependencyType,
  type CreateDependencies,
  type CreateNodes,
  type TargetConfiguration,
} from "@nx/devkit";
import { parse } from "yaml";
import { z } from "zod";

import { inputsSchema, noPackages, readOptions, runExecutor, versionOption } from "../options.ts";

const optionsSchema = z.strictObject({
  /** The inputs of each target. */
  inputs: inputsSchema.default([]),
  /** What each local generator needs, by the name of its command. */
  generators: z
    .record(
      z.string(),
      z.strictObject({
        inputs: inputsSchema.default([]),
        /** The project that builds the generator. */
        project: z.string().optional(),
        dependsOn: z.array(z.string()).default([]),
      }),
    )
    .default({}),
});

// Buf validates its templates. An error here would stop every Nx command.
const templateSchema = z.object({
  inputs: z
    .array(
      z.object({
        directory: z.string().nullish(),
        paths: z.array(z.string()).readonly().nullish(),
        proto_file: z.string().nullish(),
        module: z.string().nullish(),
      }),
    )
    .nullish(),
  plugins: z
    .array(
      z.object({
        local: z.union([z.string(), z.array(z.string()).readonly()]).nullish(),
        out: z.string(),
      }),
    )
    .nullish(),
});

type TemplateInput = Readonly<NonNullable<z.output<typeof templateSchema>["inputs"]>[number]>;

function localPaths({ directory, paths, proto_file: protoFile }: TemplateInput) {
  if (typeof protoFile === "string") {
    return [protoFile];
  }
  if (typeof directory !== "string") {
    return [];
  }
  return paths === null || paths === undefined || paths.length === 0 ? [directory] : paths;
}

/** Whether the file inputs, or a commit in the template, fix what Buf reads. */
function isFixedInput({ directory, module }: TemplateInput) {
  return typeof directory === "string" || /:[0-9a-f]{32}$/v.test(module ?? "");
}

function workspacePath(root: string, path: string) {
  // The last `.` removes a slash at the end.
  const joined = posix.join(root, path, ".");
  return posix.isAbsolute(path) || joined === ".." || joined.startsWith("../") ? undefined : joined;
}

function protoInputs(paths: ReadonlySet<string>, protos: readonly string[], workspaceRoot: string) {
  const inputs = new Set<string>();
  const sources = new Set<string>();
  for (const path of paths) {
    const folder = path === "." ? "" : `${path}/`;
    inputs.add(path.endsWith(".proto") ? path : `${folder}**/*.proto`);
    for (const file of protos) {
      if (file === path || file.startsWith(folder)) {
        sources.add(file);
      }
    }
  }

  // Buf resolves an import from the root of a module. A tool can write `buf.yaml`, which lists the modules, so a job can
  // lack it. Each file whose path ends with the import counts.
  for (const file of sources) {
    const text = readFileSync(join(workspaceRoot, file), "utf8");
    // A match stays in its line, so a quote in a comment does not hide the next import. A match in a comment only adds
    // an input.
    for (const [, importPath] of text.matchAll(
      /\bimport\s*(?:(?:public|weak|option)\s*)?["']([^"'\n]+)["']/gv,
    )) {
      for (const importedProto of protos) {
        if (sources.has(importedProto) || !`/${importedProto}`.endsWith(`/${importPath}`)) {
          continue;
        }
        sources.add(importedProto);
        inputs.add(importedProto);
      }
    }
  }
  return { inputs: [...inputs].map((input) => `{workspaceRoot}/${input}`), sources: [...sources] };
}

function readTemplates(
  root: string,
  templateFiles: readonly string[],
  generators: Readonly<Record<string, unknown>>,
  workspaceRoot: string,
) {
  const paths = new Set<string>();
  const commands = new Set<string>();
  const outputs = new Set<string>();
  let cache = true;
  for (const file of templateFiles) {
    const template = templateSchema.parse(
      parse(readFileSync(join(workspaceRoot, root, file), "utf8")),
    );
    const inputs = template.inputs ?? [];
    // With no input, Buf reads the folder where it runs.
    for (const input of inputs.length === 0 ? [{ directory: "." }] : inputs) {
      cache &&= isFixedInput(input);
      for (const localPath of localPaths(input)) {
        const path = workspacePath(root, localPath);
        if (path === undefined) {
          cache = false;
        } else {
          paths.add(path);
        }
      }
    }
    for (const plugin of template.plugins ?? []) {
      const names = [plugin.local ?? []]
        .flat()
        .map((word) => posix.basename(word))
        .filter((name) => Object.hasOwn(generators, name));
      // Only `generators` says what can change the output of a plugin.
      cache &&= names.length > 0;
      for (const name of names) {
        commands.add(name);
      }
      const out = workspacePath(root, plugin.out);
      // On a cache hit, Nx replaces the whole output folder. So the folder must not hold the template.
      if (out === undefined || !posix.relative(out, root).startsWith("..")) {
        cache = false;
      } else {
        outputs.add(`{projectRoot}/${plugin.out}`);
      }
    }
  }
  return { cache, paths, commands, outputs };
}

function bufProject(
  root: string,
  templateFiles: readonly string[],
  protos: readonly string[],
  workspaceRoot: string,
  pluginOptions: unknown,
) {
  const options = readOptions("buf", optionsSchema, pluginOptions);
  const { cache, paths, commands, outputs } = readTemplates(
    root,
    templateFiles,
    options.generators,
    workspaceRoot,
  );
  const { inputs, sources } = protoInputs(paths, protos, workspaceRoot);
  const generators = Object.entries(options.generators)
    .filter(([name]) => commands.has(name))
    .map(([, generator]) => generator);
  const target: TargetConfiguration = {
    executor: runExecutor,
    cache,
    dependsOn: generators.flatMap(({ dependsOn }) => dependsOn),
    inputs: [
      ...options.inputs,
      ...noPackages,
      "{workspaceRoot}/**/buf.{yaml,lock}",
      ...templateFiles.map((file) => `{projectRoot}/${file}`),
      ...inputs,
      ...generators.flatMap((generator) => generator.inputs),
    ],
    outputs: [...outputs],
    options: {
      ...versionOption,
      cwd: root,
      commands: templateFiles.map((file, index) => ({
        command: ["buf", "generate", "--template", file],
        forwardAllArgs: index === templateFiles.length - 1,
      })),
    },
  };
  return {
    tags: ["buf"],
    metadata: {
      bufSources: sources,
      bufGeneratorProjects: generators.flatMap(({ project }) => project ?? []),
    },
    targets: {
      "generate-proto": target,
      // `project.json` replaces this target when it defines `generate`.
      generate: { executor: "nx:noop", dependsOn: ["generate-proto"] },
    },
  };
}

export const createNodes: CreateNodes = [
  "**/{buf.gen.yaml,buf.gen.*.yaml,*.proto}",
  (files, options, { workspaceRoot }) => {
    const protos = files.filter((file) => file.endsWith(".proto"));
    const templates = files.filter((file) => file.endsWith(".yaml"));
    return templates
      .filter((file) => posix.basename(file) === "buf.gen.yaml")
      .map((file) => {
        const root = posix.dirname(file);
        // The main template can clean a parent of a companion template's output.
        const companions = templates
          .filter((template) => template !== file && posix.dirname(template) === root)
          .toSorted();
        const templateFiles = [file, ...companions].map((path) => posix.basename(path));
        return [
          file,
          { projects: { [root]: bufProject(root, templateFiles, protos, workspaceRoot, options) } },
        ];
      });
  },
];

const metadataSchema = z.object({
  bufSources: z.array(z.string()),
  bufGeneratorProjects: z.array(z.string()),
});

export const createDependencies: CreateDependencies = (_options, { projects, fileMap }) => {
  const owners = new Map<string, string>();
  for (const [name, files] of Object.entries(fileMap.projectFileMap)) {
    for (const { file } of files) {
      if (file.endsWith(".proto")) {
        owners.set(file, name);
      }
    }
  }
  return Object.entries(projects).flatMap(([source, project]) => {
    const { data } = metadataSchema.safeParse(project.metadata);
    if (data === undefined) {
      return [];
    }
    const targets = new Set<string>();
    for (const file of data.bufSources) {
      const owner = owners.get(file);
      // Root `proto/` files belong to no project and stay in file inputs.
      if (owner !== undefined) {
        targets.add(owner);
      }
    }
    for (const generator of data.bufGeneratorProjects) {
      targets.add(generator);
    }
    targets.delete(source);
    // Nx caches static edges per file. An import can change without a change to the template.
    return [...targets].map((target) => ({ source, target, type: DependencyType.implicit }));
  });
};
