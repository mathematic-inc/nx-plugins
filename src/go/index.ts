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
import { inputsSchema, packageInput, packageName, readOptions, runExecutor } from "../options.ts";

const optionsSchema = z.strictObject({
  /** The hk step that checks the format. Without it, `golangci-lint fmt` does. */
  hkFormatStep: z.string().optional(),
  /** Whether `test` writes an LCOV report. Each `go.mod` then has gcov2lcov as a `tool`. */
  lcov: z.boolean().default(false),
  /** The inputs that `lint` adds, such as the configuration of golangci-lint in the root of the workspace. */
  lintInputs: inputsSchema.default([]),
  /** The inputs that `test` adds. */
  testInputs: inputsSchema.default([]),
});
type Inputs = NonNullable<TargetConfiguration["inputs"]>;
interface Options {
  readonly hkFormatStep?: string | undefined;
  readonly lcov: boolean;
  readonly lintInputs: Inputs;
  readonly testInputs: Inputs;
}

const goEnvironment =
  "go env GOVERSION GOOS GOARCH GOAMD64 GOARM64 CGO_ENABLED GOFLAGS GOEXPERIMENT GOTOOLCHAIN";

function goInputs(workspaceRoot: string): Inputs {
  return [
    "default",
    "^default",
    packageInput,
    "{workspaceRoot}/go.work",
    "{workspaceRoot}/go.work.sum",
    "{workspaceRoot}/**/go.{mod,sum}",
    { env: "GOWORK" },
    // Nx runs this command without the executor.
    { runtime: [...toolPrefix(workspaceRoot), goEnvironment].join(" ") },
    { dependentTasksOutputFiles: "**/*.go" },
  ];
}

function testTarget(
  root: string,
  { lcov, testInputs }: Options,
  workspaceRoot: string,
): TargetConfiguration {
  const target = {
    executor: runExecutor,
    cache: true,
    inputs: [...goInputs(workspaceRoot), ...testInputs],
  };
  // Nx has its own cache, so `-count=1` turns off the one of Go.
  const command = ["go", "test", "-count=1"];
  if (!lcov) {
    return { ...target, options: { cwd: root, command: [...command, "./..."] }, outputs: [] };
  }

  const coverageDir = posix.join("coverage", root, "test/all");
  const relativeCoverageDir = posix.relative(root, coverageDir);
  const profile = `${relativeCoverageDir}/cover.out`;
  const report = `${relativeCoverageDir}/lcov.info`;
  return {
    ...target,
    options: {
      cwd: root,
      coverpkg: "./...",
      commands: [
        {
          command: [
            "node",
            "-e",
            "require('node:fs').mkdirSync(process.argv[1], { recursive: true })",
            relativeCoverageDir,
          ],
          forwardAllArgs: false,
        },
        {
          command: [...command, "-coverpkg={args.coverpkg}", "-coverprofile", profile, "./..."],
          forwardAllArgs: true,
        },
        {
          command: [
            "go",
            "tool",
            "gcov2lcov",
            "-use-absolute-source-path",
            "-infile",
            profile,
            "-outfile",
            report,
          ],
          forwardAllArgs: false,
        },
        {
          // Node finds the package from the module's folder, so the target holds no path of this checkout.
          command: ["node", "-e", `import('${packageName}/go/rewrite-lcov-paths')`, report],
          forwardAllArgs: false,
        },
      ],
    },
    outputs: [`{workspaceRoot}/${coverageDir}/lcov.info`],
  };
}

function moduleTargets(
  root: string,
  options: Options,
  workspaceRoot: string,
): Record<string, TargetConfiguration> {
  const { hkFormatStep, lintInputs } = options;
  const hkArgs = ["--step", hkFormatStep ?? "", "--glob", posix.join(root, "**/*.go")];
  const [format, checkFormat] =
    hkFormatStep === undefined
      ? [
          ["golangci-lint", "fmt", "./..."],
          ["golangci-lint", "fmt", "--diff", "./..."],
        ]
      : [
          ["hk", "fix", ...hkArgs],
          ["hk", "check", ...hkArgs],
        ];
  return {
    fmt: { executor: runExecutor, cache: false, options: { cwd: root, command: format } },
    lint: {
      executor: runExecutor,
      cache: true,
      options: {
        cwd: root,
        commands: [
          { command: checkFormat, forwardAllArgs: false },
          { command: ["go", "vet", "./..."], forwardAllArgs: false },
          { command: ["golangci-lint", "run", "./..."], forwardAllArgs: true },
        ],
      },
      inputs: [...goInputs(workspaceRoot), ...lintInputs],
      outputs: [],
    },
    test: testTarget(root, options, workspaceRoot),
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
    const options = readOptions("go", optionsSchema, pluginOptions);
    return files.map((file) => {
      const root = posix.dirname(file);
      const [modulePath] = firstArguments(readDirectives(join(workspaceRoot, file)), "module");
      const name = modulePath === undefined ? undefined : projectName(modulePath);
      return [
        file,
        { projects: { [root]: { name, targets: moduleTargets(root, options, workspaceRoot) } } },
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
