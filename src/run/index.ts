import { execFileSync, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { mkdtempDisposableSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";

import type { ExecutorContext } from "@nx/devkit";
import { z } from "zod";

import { toolPrefix } from "../mise.ts";

// A body reads its `args` and then the caller's arguments as "$@".
type Command =
  | readonly string[]
  | { readonly shell: string; readonly body: string; readonly args?: readonly string[] };
interface Step {
  readonly command: Command;
  readonly forwardAllArgs?: boolean;
  readonly pipe?: readonly string[];
  readonly stdout?: string | false;
}
interface Options {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly command?: Command;
  readonly forwardAllArgs?: boolean;
  readonly commands?: readonly Step[];
  readonly tempDir?: string | true;
  readonly cleanEnv?: boolean;
  readonly continueOnError?: boolean;
}

type Context = Readonly<
  Pick<ExecutorContext, "root" | "projectName" | "targetName" | "configurationName">
> & {
  readonly target?: {
    readonly options?: Options;
    readonly configurations?: Readonly<Record<string, Options>>;
  };
  readonly taskGraph?: {
    readonly tasks: Readonly<
      Record<string, { readonly overrides: Readonly<Record<string, unknown>> }>
    >;
  };
};

function start([program, ...args]: readonly string[], options: SpawnOptions): ChildProcess {
  if (program === undefined) {
    throw new Error("The command is empty.");
  }
  return spawn(program, args, options);
}

/** Gives the text to add to the name of a command that failed. */
type Failure = string | undefined;

function failure(child: ChildProcess): Promise<Failure> {
  return new Promise((done) => {
    child.once("error", ({ message }) => {
      done(`: ${message}`);
    });
    child.once("close", (status) => {
      done(status === 0 ? undefined : "");
    });
  });
}

/** `PATH` with the programs of the npm packages that `cwd` and its parents install, as in `nx:run-commands`. */
function pathWithPackages(cwd: string, root: string): string {
  const folders = [];
  let folder = cwd;
  for (;;) {
    folders.push(join(folder, "node_modules", ".bin"));
    const parent = dirname(folder);
    if (folder === root || folder === parent) {
      return [...folders, process.env.PATH].join(delimiter);
    }
    folder = parent;
  }
}

type ResolvedOptions = Readonly<Record<string, unknown>>;

function optionValue(resolvedOptions: ResolvedOptions, key: string, option: string): string {
  const value = resolvedOptions[option];
  if (typeof value !== "string" && typeof value !== "number") {
    throw new TypeError(`Set {${key}} to a string or number.`);
  }
  return String(value);
}

function prepareStepContext(
  options: Options,
  resolvedOptions: ResolvedOptions,
  cwd: string,
  root: string,
  temp?: string,
  home?: string,
) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: pathWithPackages(cwd, root),
    NX_WORKSPACE_ROOT: root,
  };
  const prefix = [...toolPrefix(root)];
  const usesMise = prefix.length > 0;
  let miseVariables: Readonly<Record<string, string>> | undefined;
  // `mise exec` sets these variables for each command.
  const taskEnv = (): Readonly<NodeJS.ProcessEnv> => {
    if (!usesMise) {
      return env;
    }
    if (miseVariables === undefined) {
      const miseEnvJson = execFileSync("mise", ["env", "--json"], { cwd, env, encoding: "utf8" });
      miseVariables = z.record(z.string(), z.string()).parse(JSON.parse(miseEnvJson));
    }
    return { ...env, ...miseVariables, NX_WORKSPACE_ROOT: root };
  };
  const expand = (arg: string): string =>
    arg.replaceAll(
      /\{(tempDir|env\.(\w+)(?::-((?:[^\{\}]|\{[^\{\}]*\})*))?|args\.(\w+))\}/gv,
      (
        _,
        key: string,
        name: string | undefined,
        fallback: string | undefined,
        option: string | undefined,
      ) => {
        if (option !== undefined) {
          return optionValue(resolvedOptions, key, option);
        }
        const value = name === undefined ? temp : taskEnv()[name];
        // Defaults can nest one level. Environment values stay literal.
        if (fallback !== undefined && (value === undefined || value === "")) {
          return expand(fallback);
        }
        if (value === undefined) {
          throw new Error(`Missing ${key} in ${cwd}`);
        }
        return value;
      },
    );
  const variables = Object.entries(options.env ?? {}).map(
    ([key, value]) => [key, expand(value)] as const,
  );
  if (options.cleanEnv === true) {
    prefix.push(
      "env",
      "-i",
      `PATH=${taskEnv().PATH}`,
      `HOME=${home}`,
      `TMPDIR=${home}`,
      ...variables.map(([key, value]) => `${key}=${value}`),
    );
  } else {
    for (const [key, value] of variables) {
      env[key] = value;
    }
  }
  return { cwd, env: Object.freeze(env), prefix: Object.freeze(prefix), expand };
}

async function runStep(
  step: Step,
  args: readonly string[],
  { cwd, env, prefix, expand }: Readonly<ReturnType<typeof prepareStepContext>>,
): Promise<string[]> {
  const { command } = step;
  const argv =
    "shell" in command
      ? [
          command.shell,
          "-c",
          command.body,
          "task",
          ...(command.args ?? []).map((arg) => expand(arg)),
        ]
      : command.map((arg) => expand(arg));
  argv.push(...args);
  const pipeArgv = step.pipe?.map((arg) => expand(arg));
  const outputPath =
    typeof step.stdout === "string" ? resolve(cwd, expand(step.stdout)) : undefined;
  try {
    await using output = outputPath === undefined ? undefined : await open(outputPath, "w");
    const stdout = step.stdout === false ? "ignore" : (output?.fd ?? "inherit");
    const producer = start([...prefix, ...argv], {
      cwd,
      env,
      stdio: ["inherit", pipeArgv ? "pipe" : stdout, "inherit"],
    });
    const checks: [string, Promise<Failure>][] = [[argv.join(" "), failure(producer)]];
    if (pipeArgv && producer.stdout) {
      const consumer = start([...prefix, ...pipeArgv], {
        cwd,
        env,
        stdio: ["pipe", stdout, "inherit"],
      });
      if (!consumer.stdin) {
        throw new Error("The pipe has no input.");
      }
      checks.push(
        [pipeArgv.join(" "), failure(consumer)],
        [
          `pipe from ${argv.join(" ")} to ${pipeArgv.join(" ")}`,
          pipeline(producer.stdout, consumer.stdin).then(
            () => undefined,
            () => "",
          ),
        ],
      );
    }
    const results = await Promise.all(
      checks.map(async ([name, result]) => ({ name, reason: await result })),
    );
    return results.flatMap(({ name, reason }) => (reason === undefined ? [] : [name + reason]));
  } catch (error) {
    return [`${argv.join(" ")}: ${error instanceof Error ? error.message : String(error)}`];
  }
}

export default async function run(
  resolvedOptions: ResolvedOptions,
  context: Context,
): Promise<{ success: boolean }> {
  const { root, projectName, targetName, configurationName } = context;
  const id = [projectName, targetName, configurationName].filter(Boolean).join(":");
  const task = context.taskGraph?.tasks[id];
  if (task === undefined || context.target === undefined) {
    throw new Error(`Missing configuration for ${id}`);
  }
  const configuration = context.target.configurations?.[configurationName ?? ""];
  const options: Options = { ...context.target.options, ...configuration };

  // run-commands treats flags such as --env and --cwd as executor options, even after --.
  const argvKey = "__overrides_unparsed__";
  const args = task.overrides[argvKey] ?? [];
  if (!Array.isArray(args) || !args.every((arg): arg is string => typeof arg === "string")) {
    throw new Error(`Invalid arguments for ${id}`);
  }
  const cwd = resolve(root, options.cwd ?? ".");
  const steps: readonly Step[] | undefined =
    // The `command` of a configuration also replaces the `commands` of the target.
    configuration?.commands ??
    (configuration?.command && [{ command: configuration.command }]) ??
    options.commands ??
    (options.command && [{ command: options.command }]);
  if (steps === undefined || steps.length === 0) {
    throw new Error(`Missing command for ${id}`);
  }

  using home =
    options.cleanEnv === true ? mkdtempDisposableSync(resolve(tmpdir(), "nx-")) : undefined;
  using temp =
    options.tempDir === undefined
      ? undefined
      : mkdtempDisposableSync(
          resolve(options.tempDir === true ? tmpdir() : resolve(cwd, options.tempDir), "nx-"),
        );
  const stepContext = prepareStepContext(
    options,
    resolvedOptions,
    cwd,
    root,
    temp?.path,
    home?.path,
  );
  const failedCommands: string[] = [];
  for (const step of steps) {
    const forward = step.forwardAllArgs ?? options.forwardAllArgs ?? true;
    const failedStepCommands = await runStep(step, forward ? args : [], stepContext);
    failedCommands.push(...failedStepCommands);
    if (failedStepCommands.length > 0 && options.continueOnError !== true) {
      break;
    }
  }
  for (const failedCommand of failedCommands) {
    process.stderr.write(`Failed: ${failedCommand}\n`);
  }
  return { success: failedCommands.length === 0 };
}
