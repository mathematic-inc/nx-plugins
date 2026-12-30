import { readFileSync } from "node:fs";
import { join, posix } from "node:path";

import type { CreateNodes, TargetConfiguration } from "@nx/devkit";
import { parse } from "yaml";
import { z } from "zod";

import { readOptions, runExecutor, versionOption } from "../options.ts";

const optionsSchema = z.strictObject({});

// The compiler validates its configuration. An error here would stop every Nx command.
const configSchema = z.object({
  extends: z.string().nullish(),
  "environment-variables": z.record(z.string(), z.unknown()).nullish(),
  "output-dir": z.string().nullish(),
  emit: z.array(z.string()).nullish(),
  options: z
    .record(z.string(), z.object({ "emitter-output-dir": z.string().nullish() }).nullish())
    .nullish(),
});

const holds = (folder: string, file: string) => !posix.relative(folder, file).startsWith("..");

/**
 * The folder that an emitter writes, from the root of the workspace. It is `undefined` if only the
 * compiler can tell, or if Nx cannot replace the folder on a cache hit.
 */
function emitterFolder(
  root: string,
  emitter: string,
  path: string,
  sources: readonly string[],
): string | undefined {
  const [, subpath] =
    /^\{(?:project-root|cwd)\}((?:\/[^\{\}]*)?)$/v.exec(
      path.replaceAll("{emitter-name}", emitter),
    ) ?? [];
  // The compiler takes the name of a local emitter from its `package.json`.
  if (subpath === undefined || !/^(?:@[\w.\-]+\/)?\w[\w.\-]*$/v.test(emitter)) {
    return undefined;
  }
  // The last `.` removes a slash at the end.
  const folder = posix.join(root, subpath, ".");
  return folder.startsWith("..") || sources.some((file) => holds(folder, file))
    ? undefined
    : folder;
}

function compileTarget(
  file: string,
  sources: readonly string[],
  workspaceRoot: string,
): TargetConfiguration {
  const root = posix.dirname(file);
  const config = configSchema.parse(parse(readFileSync(join(workspaceRoot, file), "utf8")) ?? {});
  const outputDir = config["output-dir"] ?? "{cwd}/tsp-output";
  const folders = (config.emit ?? []).map((emitter) => {
    const path = config.options?.[emitter]?.["emitter-output-dir"] ?? "{output-dir}/{emitter-name}";
    return emitterFolder(
      root,
      emitter,
      path.replaceAll("{output-dir}", () => outputDir),
      [file, ...sources],
    );
  });
  const outputs = folders
    .filter((folder) => folder !== undefined)
    .map((folder) =>
      holds(root, folder)
        ? `{projectRoot}/${posix.relative(root, folder)}`
        : `{workspaceRoot}/${folder}`,
    );
  return {
    executor: runExecutor,
    options: { ...versionOption, cwd: root, command: ["tsp", "compile", "."] },
    // A parent configuration can add an emitter.
    cache: typeof config.extends !== "string" && !folders.includes(undefined),
    inputs: [
      "default",
      "^default",
      // Git can track the output.
      ...outputs
        .filter((output) => output.startsWith("{projectRoot}"))
        .map((output) => `!${output}/**/*`),
      ...Object.keys(config["environment-variables"] ?? {}).map((env) => ({ env })),
      { dependentTasksOutputFiles: "**/*.tsp" },
    ],
    outputs,
  };
}

export const createNodes: CreateNodes = [
  "**/{tspconfig.yaml,*.tsp}",
  (files, pluginOptions, { workspaceRoot }) => {
    readOptions("typespec", optionsSchema, pluginOptions);
    const sources = files.filter((file) => file.endsWith(".tsp"));
    return files
      .filter((file) => posix.basename(file) === "tspconfig.yaml")
      .map((file) => {
        const targets = { compile: compileTarget(file, sources, workspaceRoot) };
        return [file, { projects: { [posix.dirname(file)]: { tags: ["typespec"], targets } } }];
      });
  },
];
