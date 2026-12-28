import assert from "node:assert/strict";
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { DependencyType, type ProjectConfiguration } from "@nx/devkit";
import { test } from "vitest";
import { z } from "zod";

import { createDependencies, createNodes } from "./index.ts";

const crate = (name: string) =>
  `[package]\nname = "${name}"\nversion = "0.0.0"\nedition = "2024"\n`;

// One crate at the root of the repository, with the folder that `cargo fuzz init` makes.
const files = {
  "Cargo.toml": `[workspace]\n${crate("reader")}`,
  "buf.gen.yaml": "",
  "src/lib.rs": "",
  "fuzz/Cargo.toml": `[workspace]\n${crate("reader-fuzz")}[[bin]]\nname = "read"\npath = "read.rs"\n`,
};

async function inferProjects(
  options?: unknown,
  workspaceFiles: Readonly<Record<string, string>> = files,
) {
  using directory = mkdtempDisposableSync(join(realpathSync(tmpdir()), "nx-rust-"));
  const workspaceRoot = directory.path;
  for (const [file, text] of Object.entries(workspaceFiles)) {
    const path = join(workspaceRoot, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  const configFiles = Object.keys(workspaceFiles).filter((file) =>
    /(?:Cargo\.toml|buf\.gen\.yaml)$/v.test(file),
  );
  const nodes = await createNodes[1](configFiles, options, {
    workspaceRoot,
    nxJsonConfiguration: {},
  });
  const projects: Record<string, Omit<ProjectConfiguration, "root">> = {};
  for (const [, node] of nodes) {
    Object.assign(projects, node.projects);
  }
  return projects;
}

test("a crate at the root generates its own Buf code", async () => {
  const projects = await inferProjects();
  assert.deepEqual(projects["."]?.targets?.["generate-rust-proto"]?.dependsOn, [
    "reader:generate-proto",
  ]);
});

test("a crate at the root has an edge to the project of each path dependency", async () => {
  const fileMap = { projectFileMap: {}, nonProjectFiles: [] };
  const edges = await createDependencies(undefined, {
    workspaceRoot: ".",
    nxJsonConfiguration: {},
    projects: {
      reader: { root: ".", metadata: { cargoPackage: "reader", cargoDependencies: ["parser"] } },
      "@acme/parser": { root: "crates/parser", metadata: { cargoPackage: "parser" } },
    },
    fileMap,
    filesToProcess: fileMap,
    externalNodes: {},
  });
  assert.deepEqual(edges, [
    { source: "reader", target: "@acme/parser", type: DependencyType.implicit },
  ]);
});

test("a fuzz folder at the root is a project", async () => {
  const projects = await inferProjects({ fuzzTags: ["type:test"] });
  assert.equal(projects.fuzz?.name, "reader-fuzz");
  assert.deepEqual(projects.fuzz.tags, ["type:test"]);
  assert.ok(projects.fuzz.targets?.["fuzz-read"]);
});

test("only the audit project gets the audits", async () => {
  assert.deepEqual(Object.keys(await inferProjects()), [".", "fuzz"]);
  const projects = await inferProjects({ auditProject: "tools" });
  assert.deepEqual(projects.tools?.targets?.["lint-cargo-deny-fuzz"]?.dependsOn, [
    "lint-cargo-fetch-fuzz",
  ]);
  assert.ok(projects.tools.targets["lint-cargo-deny"]);
});

test("the options add arguments to the command of each target", async () => {
  const args = {
    check: ["--locked", "--all-targets"],
    lint: ["--locked"],
    test: ["--locked", "--no-tests=pass"],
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
  assert.deepEqual(command("test"), [
    "cargo",
    "nextest",
    "run",
    "-p",
    "reader",
    "--locked",
    "--no-tests=pass",
  ]);
});

test("only a crate with a library has doc tests", async () => {
  const { "src/lib.rs": library, ...others } = files;
  assert.ok((await inferProjects())["."]?.targets?.["test-docs"]);
  const projects = await inferProjects(undefined, { ...others, "src/main.rs": library });
  assert.ok(projects["."]?.targets?.test);
  assert.equal(projects["."].targets["test-docs"], undefined);
});
