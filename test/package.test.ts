import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { test } from "vitest";
import { z } from "zod";

const packageRoot = resolve(import.meta.dirname, "..");
// The folder `run` holds the executor, and each other folder is a plugin.
const plugins = readdirSync(join(packageRoot, "src"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== "run")
  .map(({ name }) => name);

// Nx loads the built package from `node_modules`, where Node does not run TypeScript.
test("Nx loads each plugin of the built package and runs a target with its executor", () => {
  using folder = mkdtempDisposableSync(join(realpathSync(tmpdir()), "nx-plugins-"));
  const root = folder.path;
  const files = {
    "package.json": '{ "name": "fixture", "private": true }',
    "nx.json": JSON.stringify({
      neverConnectToCloud: true,
      plugins: plugins.map((plugin) => `@mathematic-inc/nx-plugins/${plugin}`),
    }),
    "Cargo.toml": '[workspace]\nresolver = "3"\nmembers = ["reader"]\n',
    "reader/Cargo.toml": '[package]\nname = "reader"\nversion = "0.0.0"\nedition = "2024"\n',
    "reader/src/lib.rs": "",
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  for (const [name, target] of [
    ["nx", "node_modules/nx"],
    ["@nx/devkit", "node_modules/@nx/devkit"],
    ["@mathematic-inc/nx-plugins", "."],
  ] as const) {
    mkdirSync(dirname(join(root, "node_modules", name)), { recursive: true });
    symlinkSync(join(packageRoot, target), join(root, "node_modules", name), "junction");
  }

  const nx = (...args: readonly string[]) => {
    const env = { ...process.env, NX_DAEMON: "false", NX_TUI: "false" };
    const program = join(root, "node_modules/nx/dist/bin/nx.js");
    const { status, stdout, stderr } = spawnSync(process.execPath, [program, ...args], {
      cwd: root,
      encoding: "utf8",
      env,
    });
    assert.equal(status, 0, stdout + stderr);
  };
  nx("graph", "--file=graph.json");
  const project = z.object({ data: z.object({ targets: z.record(z.string(), z.unknown()) }) });
  const { graph } = z
    .object({ graph: z.object({ nodes: z.record(z.string(), project) }) })
    .parse(JSON.parse(readFileSync(join(root, "graph.json"), "utf8")));
  const targets = Object.values(graph.nodes).flatMap(({ data }) => Object.keys(data.targets));
  assert.deepEqual(new Set(targets), new Set(["build", "check", "lint", "test", "test-docs"]));
  nx("run", "reader:check", "--outputStyle=static", "--", "--offline");
}, 60_000);
