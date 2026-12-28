import assert from "node:assert/strict";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { DependencyType, type FileMap, type ProjectConfiguration } from "@nx/devkit";
import { test } from "vitest";

import { createDependencies, createNodes } from "./index.ts";

const template = `
inputs:
  - directory: proto
  - directory: ../owner/proto
plugins:
  - local: protoc-gen-es
    out: gen
`;

const protoInputs = (inputs: readonly unknown[] = []) =>
  inputs.filter((input) => typeof input === "string" && input.endsWith(".proto"));

async function resolveGraph(files: Readonly<Record<string, string>>, options?: unknown) {
  using directory = mkdtempDisposableSync(join(tmpdir(), "nx-buf-"));
  const workspaceRoot = directory.path;
  const fileMap: FileMap = { projectFileMap: {}, nonProjectFiles: [] };
  const projects: Record<string, ProjectConfiguration> = {};
  for (const [file, text] of Object.entries(files)) {
    const path = join(workspaceRoot, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    const [root] = file.split("/");
    if (root === undefined || root === "proto") {
      continue;
    }
    projects[root] = { root };
    fileMap.projectFileMap[root] ??= [];
    fileMap.projectFileMap[root].push({ file, hash: "" });
  }
  const context = { workspaceRoot, nxJsonConfiguration: {} };
  const nodes = await createNodes[1](Object.keys(files), options, context);
  for (const [, node] of nodes) {
    for (const [root, project] of Object.entries(node.projects ?? {})) {
      projects[root] = { root, ...project };
    }
  }
  const dependencies = await createDependencies(options, {
    ...context,
    projects,
    fileMap,
    filesToProcess: fileMap,
    externalNodes: {},
  });
  return { dependencies, projects };
}

test("public and weak imports add one edge per owner and stop at a cycle", async () => {
  const { projects, dependencies } = await resolveGraph({
    "client/buf.gen.yaml": template,
    "client/proto/local.proto": 'import "main.proto";',
    "owner/proto/other.proto": "",
    "owner/proto/main.proto": 'import public "shared.proto";',
    "shared/proto/shared.proto": 'import weak "option.proto";',
    "options/proto/option.proto": 'import "main.proto";\nimport "root.proto";',
    "proto/root.proto": 'import "google/protobuf/descriptor.proto";',
  });
  assert.deepEqual(dependencies, [
    { source: "client", target: "owner", type: DependencyType.implicit },
    { source: "client", target: "shared", type: DependencyType.implicit },
    { source: "client", target: "options", type: DependencyType.implicit },
  ]);
  assert.deepEqual(protoInputs(projects.client?.targets?.["generate-proto"]?.inputs), [
    "{workspaceRoot}/client/proto/**/*.proto",
    "{workspaceRoot}/owner/proto/**/*.proto",
    "{workspaceRoot}/shared/proto/shared.proto",
    "{workspaceRoot}/options/proto/option.proto",
    "{workspaceRoot}/proto/root.proto",
  ]);
});

test("an import takes each file whose path ends with it, in any folder", async () => {
  const { projects, dependencies } = await resolveGraph({
    "client/buf.gen.yaml": template,
    "client/proto/local.proto": 'import "same.proto";',
    "first/schemas/same.proto": "",
    "second/proto/same.proto": "",
    "third/proto/not-same.proto": "",
  });
  assert.deepEqual(protoInputs(projects.client?.targets?.["generate-proto"]?.inputs), [
    "{workspaceRoot}/client/proto/**/*.proto",
    "{workspaceRoot}/owner/proto/**/*.proto",
    "{workspaceRoot}/first/schemas/same.proto",
    "{workspaceRoot}/second/proto/same.proto",
  ]);
  assert.deepEqual(
    dependencies.map(({ target }) => target),
    ["first", "second"],
  );
});

test("an import counts anywhere on a line, with `option` and with no space", async () => {
  const { projects } = await resolveGraph({
    "client/buf.gen.yaml": template,
    "client/proto/local.proto": `edition = "2024"; import "first.proto"; import option "second.proto";
// This import's path has no space.
import"third.proto";`,
    "first/proto/first.proto": "",
    "second/proto/second.proto": "",
    "third/proto/third.proto": "",
  });
  assert.deepEqual(protoInputs(projects.client?.targets?.["generate-proto"]?.inputs), [
    "{workspaceRoot}/client/proto/**/*.proto",
    "{workspaceRoot}/owner/proto/**/*.proto",
    "{workspaceRoot}/first/proto/first.proto",
    "{workspaceRoot}/second/proto/second.proto",
    "{workspaceRoot}/third/proto/third.proto",
  ]);
});

const localPlugin = "plugins: [{ local: protoc-gen-es, out: gen }]";

for (const { name, text, inputs, cache } of [
  { name: "no inputs", text: localPlugin, inputs: ["client/**/*.proto"], cache: true },
  {
    name: "an empty list of inputs",
    text: `inputs: []\n${localPlugin}`,
    inputs: ["client/**/*.proto"],
    cache: true,
  },
  {
    name: "a folder with a slash at the end and no paths",
    text: `inputs: [{ directory: ./proto/, paths: [] }]\n${localPlugin}`,
    inputs: ["client/proto/**/*.proto"],
    cache: true,
  },
  {
    name: "a folder with paths",
    text: `inputs: [{ directory: proto, paths: [proto/local.proto, proto/other] }]\n${localPlugin}`,
    inputs: ["client/proto/local.proto", "client/proto/other/**/*.proto"],
    cache: true,
  },
  {
    name: "a folder with an absolute path",
    text: `inputs: [{ directory: /proto }]\n${localPlugin}`,
    inputs: [],
    cache: false,
  },
  {
    name: "a folder outside the workspace",
    text: `inputs: [{ directory: ../../proto }]\n${localPlugin}`,
    inputs: [],
    cache: false,
  },
  {
    name: "a file",
    text: `inputs: [{ proto_file: proto/local.proto }]\n${localPlugin}`,
    inputs: ["client/proto/local.proto"],
    cache: false,
  },
  {
    name: "a module at a commit",
    text: `inputs: [{ module: 'buf.build/acme/weather:8ac61b9e502343289c8c42b17aa5b245' }]\n${localPlugin}`,
    inputs: [],
    cache: true,
  },
  {
    name: "a module at a label",
    text: `inputs: [{ module: 'buf.build/acme/weather:main' }]\n${localPlugin}`,
    inputs: [],
    cache: false,
  },
  {
    name: "a Git repository",
    text: `inputs: [{ git_repo: 'https://example.com/weather.git', branch: main }]\n${localPlugin}`,
    inputs: [],
    cache: false,
  },
  {
    name: "an archive",
    text: `inputs: [{ tarball: weather.tar.gz }]\n${localPlugin}`,
    inputs: [],
    cache: false,
  },
  {
    name: "an image",
    text: `inputs: [{ binary_image: weather.binpb }]\n${localPlugin}`,
    inputs: [],
    cache: false,
  },
  {
    name: "a remote plugin",
    text: "plugins: [{ remote: buf.build/bufbuild/es, out: gen }]",
    inputs: ["client/**/*.proto"],
    cache: false,
  },
  {
    name: "a plugin of protoc",
    text: "plugins: [{ protoc_builtin: java, out: gen }]",
    inputs: ["client/**/*.proto"],
    cache: false,
  },
  {
    name: "a generator that the options do not name",
    text: "plugins: [{ local: protoc-gen-other, out: gen }]",
    inputs: ["client/**/*.proto"],
    cache: false,
  },
  {
    name: "an output that holds the template",
    text: "plugins: [{ local: protoc-gen-es, out: . }]",
    inputs: ["client/**/*.proto"],
    cache: false,
  },
  {
    name: "an output outside the workspace",
    text: "plugins: [{ local: protoc-gen-es, out: ../../gen }]",
    inputs: ["client/**/*.proto"],
    cache: false,
  },
]) {
  test(`${name}: the target is ${cache ? "" : "not "}cached`, async () => {
    const { projects } = await resolveGraph(
      { "client/buf.gen.yaml": text, "client/proto/local.proto": "" },
      { generators: { "protoc-gen-es": {} } },
    );
    assert.deepEqual(
      protoInputs(projects.client?.targets?.["generate-proto"]?.inputs),
      inputs.map((input) => `{workspaceRoot}/${input}`),
    );
    assert.equal(projects.client?.targets?.["generate-proto"]?.cache, cache);
  });
}

test("a template in the root of the workspace reads each folder", async () => {
  const { projects } = await resolveGraph({
    "buf.gen.yaml": localPlugin,
    "owner/proto/main.proto": "",
  });
  assert.deepEqual(protoInputs(projects["."]?.targets?.["generate-proto"]?.inputs), [
    "{workspaceRoot}/**/*.proto",
  ]);
  assert.deepEqual(projects["."]?.metadata?.bufSources, ["owner/proto/main.proto"]);
});

test("a generator in any template adds what its options give", async () => {
  const options = {
    inputs: ["shared"],
    generators: {
      "protoc-gen-a": { inputs: ["a"], project: "generator", dependsOn: ["generator:build"] },
      "protoc-gen-b": { inputs: [{ dependentTasksOutputFiles: "**/*.go" }] },
      "protoc-gen-unused": { inputs: ["unused"], project: "unused", dependsOn: ["unused:build"] },
    },
  };
  const { projects, dependencies } = await resolveGraph(
    {
      "client/buf.gen.yaml": "plugins: [{ local: [npx, protoc-gen-b], out: gen }]",
      "client/buf.gen.extra.yaml":
        "plugins: [{ local: [go, run, example/cmd/protoc-gen-a], out: gen/extra }]",
    },
    options,
  );
  const target = projects.client?.targets?.["generate-proto"];
  assert.deepEqual(target?.inputs, [
    "shared",
    { externalDependencies: [] },
    "{workspaceRoot}/**/buf.{yaml,lock}",
    "{projectRoot}/buf.gen.yaml",
    "{projectRoot}/buf.gen.extra.yaml",
    "{workspaceRoot}/client/**/*.proto",
    "a",
    { dependentTasksOutputFiles: "**/*.go" },
  ]);
  assert.deepEqual(target.dependsOn, ["generator:build"]);
  assert.deepEqual(dependencies, [
    { source: "client", target: "generator", type: DependencyType.implicit },
  ]);
});
