import { readFileSync } from "node:fs";
import { join, posix } from "node:path";

import {
  DependencyType,
  type CreateDependencies,
  type CreateNodes,
  type TargetConfiguration,
} from "@nx/devkit";
import { z } from "zod";

import { toolPrefix } from "../mise.ts";
import { noPackages, readOptions, runExecutor, versionOption, type Inputs } from "../options.ts";

const optionsSchema = z.strictObject({});

const goEnvironment =
  "go env GOVERSION GOOS GOARCH GOAMD64 GOARM64 CGO_ENABLED GOFLAGS GOEXPERIMENT GOTOOLCHAIN";

function goInputs(workspaceRoot: string): Inputs {
  return [
    "default",
    "^default",
    ...noPackages,
    "{workspaceRoot}/go.work",
    "{workspaceRoot}/go.work.sum",
    "{workspaceRoot}/**/go.{mod,sum}",
    { env: "GOWORK" },
    // Nx runs this command without the executor.
    { runtime: [...toolPrefix(workspaceRoot), goEnvironment].join(" ") },
    { dependentTasksOutputFiles: "**/*.go" },
  ];
}

function moduleTargets(root: string, workspaceRoot: string): Record<string, TargetConfiguration> {
  const goTarget = (...args: readonly string[]) => ({
    executor: runExecutor,
    options: { ...versionOption, cwd: root, command: ["go", ...args, "./..."] },
  });
  const cached = { cache: true, inputs: goInputs(workspaceRoot), outputs: [] };
  return {
    fmt: { ...goTarget("fmt"), cache: false },
    lint: { ...goTarget("vet"), ...cached },
    // Nx has its own cache, so `-count=1` turns off the one of Go.
    test: { ...goTarget("test", "-count=1"), ...cached },
  };
}

type Directives = readonly (readonly string[])[];

/** Reads a `go.mod` or `go.work` file. Each line of a block is one directive. */
function readDirectives(path: string): Directives {
  const directives: string[][] = [];
  let block: string | undefined;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const words = [...line.matchAll(/\/\/.*|"([^"]*)"|`([^`]*)`|[\(\)]|(?:(?!\/\/)[^\s\(\)])+/gv)]
      .filter(([word]) => !word.startsWith("//"))
      .map(([word, quoted, raw]) => quoted ?? raw ?? word);
    if (words.length === 0) {
      continue;
    }
    if (words[0] === ")") {
      block = undefined;
    } else if (block !== undefined) {
      directives.push([block, ...words]);
    } else if (words[1] === "(") {
      [block] = words;
    } else {
      directives.push(words);
    }
  }
  return directives;
}

const firstArguments = (directives: Directives, name: string) =>
  directives.flatMap(([directive, argument]) =>
    directive === name && argument !== undefined ? [argument] : [],
  );

// The last `.` removes a slash at the end.
const localFolder = (root: string, path: string) => posix.join(root, path, ".");

/** Lists each module that a `replace` directive takes from a folder. */
function replacedModules(root: string, directives: Directives) {
  return directives.flatMap(([directive, modulePath, ...words]): [string, string][] => {
    const target = words[words.indexOf("=>") + 1] ?? "";
    if (directive !== "replace" || modulePath === undefined || !/^\.{1,2}(?:\/|$)/v.test(target)) {
      return [];
    }
    return [[modulePath, localFolder(root, target)]];
  });
}

/** The last word of a module path, without a major version such as `/v2`. */
const projectName = (modulePath: string) => posix.basename(modulePath.replace(/\/v\d+$/v, ""));

export const createNodes: CreateNodes = [
  "**/go.mod",
  (files, pluginOptions, { workspaceRoot }) => {
    readOptions("go", optionsSchema, pluginOptions);
    return files.map((file) => {
      const root = posix.dirname(file);
      const [modulePath] = firstArguments(readDirectives(join(workspaceRoot, file)), "module");
      const name = modulePath === undefined ? undefined : projectName(modulePath);
      return [
        file,
        { projects: { [root]: { name, targets: moduleTargets(root, workspaceRoot) } } },
      ];
    });
  },
];

export const createDependencies: CreateDependencies = (
  _options,
  { projects, fileMap, workspaceRoot },
) => {
  const files = [...Object.values(fileMap.projectFileMap), fileMap.nonProjectFiles]
    .flat()
    .map(({ file }) => file);
  const read = (file: string) => ({
    root: posix.dirname(file),
    directives: readDirectives(join(workspaceRoot, file)),
  });
  const projectNames = new Map(Object.entries(projects).map(([name, { root }]) => [root, name]));
  const modules = files
    .filter((file) => posix.basename(file) === "go.mod")
    .flatMap((file) => {
      const project = projectNames.get(posix.dirname(file));
      return project === undefined ? [] : [{ project, ...read(file) }];
    });
  const workspaces = files
    .filter((file) => posix.basename(file) === "go.work")
    .map((file) => {
      const { root, directives } = read(file);
      const folders = new Set(
        firstArguments(directives, "use").map((path) => localFolder(root, path)),
      );
      return { root, directives, folders };
    });

  return modules.flatMap(({ project, root, directives }) => {
    const folders = new Map(replacedModules(root, directives));
    for (const workspace of workspaces) {
      if (!workspace.folders.has(root)) {
        continue;
      }
      for (const [modulePath, folder] of replacedModules(workspace.root, workspace.directives)) {
        folders.set(modulePath, folder);
      }
      // Go takes a module that `use` lists before each replacement.
      for (const other of modules) {
        if (!workspace.folders.has(other.root)) {
          continue;
        }
        for (const modulePath of firstArguments(other.directives, "module")) {
          folders.set(modulePath, other.root);
        }
      }
    }
    // Nx caches static edges per file, and `go.work` can change an edge of an unchanged `go.mod`.
    return firstArguments(directives, "require").flatMap((modulePath) => {
      const target = projectNames.get(folders.get(modulePath) ?? "");
      return target === undefined
        ? []
        : [{ source: project, target, type: DependencyType.implicit }];
    });
  });
};
