import assert from "node:assert/strict";
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { DependencyType, type ProjectConfiguration } from "@nx/devkit";
import { test, vi } from "vitest";
import { z } from "zod";

import { createDependencies, createNodes } from "./index.ts";

const crate = (name: string) =>
  `[package]\nname = "${name}"\nversion = "0.0.0"\nedition = "2024"\n`;

const files = {
  "Cargo.toml": `[workspace]\n${crate("reader")}`,
  "src/lib.rs": "",
};

async function inferProjects(
  options?: unknown,
  workspaceFiles: Readonly<Record<string, string>> = files,
  manifests = Object.keys(workspaceFiles).filter((file) => file.endsWith("Cargo.toml")),
) {
  using directory = mkdtempDisposableSync(join(realpathSync(tmpdir()), "nx-rust-"));
  const workspaceRoot = directory.path;
  for (const [file, text] of Object.entries(workspaceFiles)) {
    const path = join(workspaceRoot, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  const nodes = await createNodes[1](manifests, options, {
    workspaceRoot,
    nxJsonConfiguration: {},
  });
  const projects: Record<string, Omit<ProjectConfiguration, "root">> = {};
  for (const [, node] of nodes) {
    Object.assign(projects, node.projects);
  }
  return projects;
}

test("a crate at the root has an edge to the project of each path dependency", async () => {
  const fileMap = { projectFileMap: {}, nonProjectFiles: [] };
  const edges = await createDependencies(undefined, {
    workspaceRoot: ".",
    nxJsonConfiguration: {},
    projects: {
      reader: { root: ".", metadata: { cargoDependencies: ["crates/parser", "crates/absent"] } },
      "@acme/parser": { root: "crates/parser" },
    },
    fileMap,
    filesToProcess: fileMap,
    externalNodes: {},
  });
  assert.deepEqual(edges, [
    { source: "reader", target: "@acme/parser", type: DependencyType.implicit },
  ]);
});

test("a crate that nx.json excludes is no project", async () => {
  const members = {
    "Cargo.toml": '[workspace]\nresolver = "3"\nmembers = ["reader", "legacy"]\n',
    "reader/Cargo.toml": `${crate("reader")}[dependencies]\nlegacy = { path = "../legacy" }\n`,
    "reader/src/lib.rs": "",
    "legacy/Cargo.toml": crate("legacy"),
    "legacy/src/lib.rs": "",
  };
  const projects = await inferProjects(undefined, members, ["Cargo.toml", "reader/Cargo.toml"]);
  assert.deepEqual(Object.keys(projects), ["reader"]);
  assert.deepEqual(projects.reader?.metadata, { cargoDependencies: ["legacy"] });
});

test("an error of Cargo names the command and gives its reason", async () => {
  await assert.rejects(
    inferProjects(undefined, { "Cargo.toml": "[package" }),
    /Cannot run `cargo metadata [^]*: error: /v,
  );
  vi.stubEnv("PATH", "/nowhere");
  await assert.rejects(inferProjects(), /Cannot run `cargo metadata .*ENOENT/v);
  vi.unstubAllEnvs();
});

test("the options add arguments to the command of each target", async () => {
  const args = {
    check: ["--locked", "--all-targets"],
    lint: ["--locked"],
    test: ["--locked"],
  };
  const projects = await inferProjects({ args });
  const command = (target: string) =>
    z.object({ command: z.unknown() }).parse(projects["."]?.targets?.[target]?.options).command;
  assert.deepEqual(command("build"), ["cargo", "build", "-p", "reader"]);
  assert.deepEqual(command("check"), [
    "cargo",
    "check",
    "-p",
    "reader",
    "--locked",
    "--all-targets",
  ]);
  assert.deepEqual(
    command("lint"),
    "cargo clippy -p reader --all-targets --locked -- -D warnings".split(" "),
  );
  assert.deepEqual(command("test"), "cargo test --tests -p reader --locked".split(" "));
});

test("only a crate with a library has doc tests", async () => {
  const { "src/lib.rs": library, ...others } = files;
  assert.ok((await inferProjects())["."]?.targets?.["test-docs"]);
  const projects = await inferProjects(undefined, { ...others, "src/main.rs": library });
  assert.ok(projects["."]?.targets?.test);
  assert.equal(projects["."].targets["test-docs"], undefined);
});
