import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { z } from "zod";

import run from "./index.ts";

type Target = NonNullable<Parameters<typeof run>[1]["target"]>;
type Options = NonNullable<Target["options"]>;

async function execute(options: Options, ...args: readonly string[]) {
  const task = await executeIn({}, options, ...args);
  return task;
}

async function executeIn(
  files: Readonly<Record<string, string>>,
  options: Options,
  ...args: readonly string[]
) {
  const directory = mkdtempDisposableSync(join(tmpdir(), "nx-tasks-"));
  onTestFinished(() => {
    directory.remove();
  });
  const root = directory.path;
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text, { mode: 0o755 });
  }
  using stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const { success } = await run(
    {},
    {
      root,
      projectName: "fixture",
      targetName: "test",
      target: { options: { cwd: ".", ...options } },
      taskGraph: { tasks: { "fixture:test": { overrides: { __overrides_unparsed__: args } } } },
    },
  );
  return {
    success,
    root,
    stderr: stderr.mock.calls.map(([text]) => String(text)).join(""),
    read: (file: string) => readFileSync(join(root, file), "utf8"),
  };
}

function node(code: string, ...args: readonly string[]) {
  return [process.execPath, "-e", code, "--", ...args];
}

afterEach(() => {
  vi.unstubAllEnvs();
});

test("pipe sends the first command output to the second command and saves its output", async () => {
  const command = node("process.stdout.write('hello')");
  const pipe = node(
    "process.stdin.setEncoding('utf8').on('data', text => process.stdout.write(text.toUpperCase()))",
  );
  const task = await execute({ commands: [{ command, pipe, stdout: "result" }] });
  expect(task.success).toBe(true);
  expect(task.read("result")).toBe("HELLO");
});

test.each([
  {
    side: "first",
    command: node("process.stdout.write('hello'); process.exitCode = 1"),
    pipe: node("process.stdin.on('data', () => {})"),
  },
  {
    side: "second",
    command: node("process.stdout.write('hello')"),
    pipe: node("process.stdin.on('data', () => {}).on('end', () => { process.exitCode = 1 })"),
  },
])(
  "pipe fails the task and names the $side command when it fails",
  async ({ side, command, pipe }) => {
    const task = await execute({ commands: [{ command, pipe }] });
    expect(task.success).toBe(false);
    expect(task.stderr).toBe(`Failed: ${(side === "first" ? command : pipe).join(" ")}\n`);
  },
);

test("a step that cannot open its stdout file fails, and continueOnError runs the next step", async () => {
  const task = await execute({
    continueOnError: true,
    commands: [
      { command: node(""), stdout: "missing/result" },
      { command: node("process.stdout.write('done')"), stdout: "result" },
    ],
  });
  expect(task.read("result")).toBe("done");
  expect(task.stderr).toMatch(/^Failed: .*ENOENT/v);
  expect(task.success).toBe(false);
});

test.each([
  { tempDir: true as const, code: 0 },
  { tempDir: ".", code: 1 },
])(
  "tempDir provides a folder in argv and removes it after exit code $code",
  async ({ tempDir, code }) => {
    const command = node(
      `
      const path = process.argv[1]
      require('node:fs').readdirSync(path)
      process.stdout.write(path)
      process.exitCode = Number(process.argv[2])
    `,
      "{tempDir}",
      String(code),
    );
    const task = await execute({ tempDir, commands: [{ command, stdout: "path" }] });
    const path = task.read("path");
    expect(dirname(path)).toBe(tempDir === true ? tmpdir() : task.root);
    expect(existsSync(path)).toBe(false);
    expect(task.success).toBe(code === 0);
  },
);

test("cleanEnv keeps PATH and the listed variable, excludes an outside variable and gives a private home", async () => {
  vi.stubEnv("NX_TASK_OUTSIDE", "outside");
  const command = node(`
    const env = process.env
    require('node:fs').readdirSync(env.HOME)
    process.stdout.write(JSON.stringify({ home: env.HOME, tmpdir: env.TMPDIR }))
    if ('NX_TASK_OUTSIDE' in env || !env.PATH || env.NX_TASK_INSIDE !== 'inside') process.exitCode = 1
  `);
  const task = await execute({
    cleanEnv: true,
    env: { NX_TASK_INSIDE: "inside" },
    commands: [{ command, stdout: "env" }],
  });
  expect(task.success).toBe(true);
  const { home, tmpdir: childTmpdir } = z
    .object({ home: z.string(), tmpdir: z.string() })
    .parse(JSON.parse(task.read("env")));
  expect(childTmpdir).toBe(home);
  expect(dirname(home)).toBe(tmpdir());
  expect(home).not.toBe(process.env.HOME);
  expect(existsSync(home)).toBe(false);
});

test("continueOnError runs every step and lists only the failed commands in order", async () => {
  const firstCommand = node("process.exitCode = 1");
  const lastCommand = node("process.exitCode = 2");
  const task = await execute({
    continueOnError: true,
    commands: [
      { command: firstCommand },
      { command: node("process.stdout.write('ok')"), stdout: "result" },
      { command: lastCommand },
    ],
  });
  expect(task.success).toBe(false);
  expect(task.read("result")).toBe("ok");
  expect(task.stderr).toBe(`Failed: ${firstCommand.join(" ")}\nFailed: ${lastCommand.join(" ")}\n`);
});

test("a program that is absent gives the reason", async () => {
  const task = await execute({ command: ["no-such-program", "--flag"] });
  expect(task.success).toBe(false);
  expect(task.stderr).toBe("Failed: no-such-program --flag: spawn no-such-program ENOENT\n");
});

test("a configuration replaces the options that it names", async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), "nx-tasks-"));
  const { success } = await run(
    {},
    {
      root: directory.path,
      projectName: "fixture",
      targetName: "test",
      configurationName: "production",
      target: {
        options: {
          command: node("require('fs').writeFileSync('mode', process.env.MODE)"),
          env: { MODE: "development" },
        },
        configurations: { production: { env: { MODE: "production" } } },
      },
      taskGraph: { tasks: { "fixture:test:production": { overrides: {} } } },
    },
  );
  expect(success).toBe(true);
  expect(readFileSync(join(directory.path, "mode"), "utf8")).toBe("production");
});

test("the command of a configuration replaces the commands of the target", async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), "nx-tasks-"));
  const write = (text: string) => node(`require('fs').writeFileSync('result', '${text}')`);
  const { success } = await run(
    {},
    {
      root: directory.path,
      projectName: "fixture",
      targetName: "test",
      configurationName: "production",
      target: {
        options: { commands: [{ command: write("target") }] },
        configurations: { production: { command: write("configuration") } },
      },
      taskGraph: { tasks: { "fixture:test:production": { overrides: {} } } },
    },
  );
  expect(success).toBe(true);
  expect(readFileSync(join(directory.path, "result"), "utf8")).toBe("configuration");
});

test("a failed step stops the task without continueOnError", async () => {
  const task = await execute({
    commands: [{ command: node("process.exitCode = 1") }, { command: node(""), stdout: "result" }],
  });
  expect(task.success).toBe(false);
  expect(existsSync(join(task.root, "result"))).toBe(false);
});

test("a shell body reads its expanded args before the caller arguments", async () => {
  vi.stubEnv("NX_TASK_VALUE", "value");
  const command = {
    shell: "sh",
    body: 'printf "%s," "$@"',
    args: ["{env.NX_TASK_VALUE}", "two words"],
  };
  const task = await execute({ commands: [{ command, stdout: "args" }] }, "caller");
  expect(task.read("args")).toBe("value,two words,caller,");
});

test.each([false, true])(
  "step forwardAllArgs=%s overrides the task option",
  async (forwardAllArgs) => {
    const command = node("process.stdout.write(JSON.stringify(process.argv.slice(1)))", "fixed");
    const args = ["--env", "two words"];
    const task = await execute(
      {
        forwardAllArgs: !forwardAllArgs,
        commands: [{ command, forwardAllArgs, stdout: "args" }],
      },
      ...args,
    );
    expect(task.success).toBe(true);
    expect(task.read("args")).toBe(JSON.stringify(forwardAllArgs ? ["fixed", ...args] : ["fixed"]));
  },
);

test("a step without forwardAllArgs takes the task option", async () => {
  const code =
    "require('node:fs').writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))";
  const task = await execute(
    {
      forwardAllArgs: false,
      commands: [
        { command: node(code, "default") },
        { command: node(code, "forwarded"), forwardAllArgs: true },
      ],
    },
    "caller",
  );
  expect(task.success).toBe(true);
  expect(task.read("default")).toBe("[]");
  expect(task.read("forwarded")).toBe('["caller"]');
});

test("{env.NAME} expands a variable within an argument", async () => {
  vi.stubEnv("NX_TASK_VALUE", "two words");
  const command = node("process.stdout.write(process.argv[1])", "value={env.NX_TASK_VALUE}");
  const task = await execute({ commands: [{ command, stdout: "value" }] });
  expect(task.read("value")).toBe("value=two words");
});

test("{env.NAME} names the absent variable in the error", async () => {
  vi.stubEnv("NX_TASK_VALUE", undefined);
  await expect(execute({ command: node("", "{env.NX_TASK_VALUE}") })).rejects.toThrow(
    "Missing env.NX_TASK_VALUE in ",
  );
});

test.each([
  { state: "set", value: "two words", expected: "two words" },
  { state: "unset", value: undefined, expected: "default" },
  { state: "empty", value: "", expected: "default" },
])(
  '{env.NAME:-default} expands to "$expected" when NAME is $state',
  async ({ value, expected }) => {
    vi.stubEnv("NX_TASK_VALUE", value);
    const command = node("process.stdout.write(process.argv[1])", "{env.NX_TASK_VALUE:-default}");
    const task = await execute({ commands: [{ command, stdout: "value" }] });
    expect(task.read("value")).toBe(expected);
  },
);

test("{env.NAME:-default} expands {env.NX_WORKSPACE_ROOT} in the default", async () => {
  vi.stubEnv("NX_TASK_VALUE", "");
  const command = node("process.stdout.write(process.env.NX_TASK_HOME)");
  const task = await execute({
    env: { NX_TASK_HOME: "{env.NX_TASK_VALUE:-{env.NX_WORKSPACE_ROOT}/target/tmp}" },
    commands: [{ command, stdout: "home" }],
  });
  expect(task.read("home")).toBe(`${task.root}/target/tmp`);
});

test.each([
  { cleanEnv: false, mise: false },
  { cleanEnv: true, mise: false },
  { cleanEnv: false, mise: true },
  { cleanEnv: true, mise: true },
])(
  "the packages of cwd come before those of the root and before PATH (cleanEnv: $cleanEnv, mise: $mise)",
  async ({ cleanEnv, mise }) => {
    vi.stubEnv("MISE_TRUSTED_CONFIG_PATHS", realpathSync(tmpdir()));
    // Each system has a program `false`.
    const files = {
      "node_modules/.bin/nx-task-root": "#!/bin/sh\nprintf root\n",
      "node_modules/.bin/false": "#!/bin/sh\nprintf root\n",
      "app/web/node_modules/.bin/false": "#!/bin/sh\nprintf web\n",
      ...(mise && { "mise.toml": "" }),
    };
    const task = await executeIn(files, {
      cwd: "app/web",
      cleanEnv,
      commands: ["nx-task-root", "false"].map((name) => ({ command: [name], stdout: name })),
    });
    expect(task.stderr).toBe("");
    expect([task.read("app/web/nx-task-root"), task.read("app/web/false")]).toEqual([
      "root",
      "web",
    ]);
  },
);

test("a workspace with a configuration of mise gets its tools and variables from mise", async () => {
  vi.stubEnv("MISE_TRUSTED_CONFIG_PATHS", realpathSync(tmpdir()));
  const command = node(
    "process.stdout.write(`${process.env.NX_TASK_MISE} ${process.argv[1]}`)",
    "{env.NX_TASK_MISE}",
  );
  const task = await executeIn(
    { "mise.toml": '[env]\nNX_TASK_MISE = "mise"\n' },
    { commands: [{ command, stdout: "value" }] },
  );
  expect(task.stderr).toBe("");
  expect(task.read("value")).toBe("mise mise");
});
