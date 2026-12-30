import assert from "node:assert/strict";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { test } from "vitest";

import { createNodes } from "./index.ts";

async function compileTarget(config: string) {
  using directory = mkdtempDisposableSync(join(tmpdir(), "nx-typespec-"));
  mkdirSync(join(directory.path, "spec"));
  writeFileSync(join(directory.path, "spec/tspconfig.yaml"), config);
  const nodes = await createNodes[1](
    ["other/main.tsp", "spec/api/main.tsp", "spec/tspconfig.yaml"],
    undefined,
    { workspaceRoot: directory.path, nxJsonConfiguration: {} },
  );
  assert.equal(nodes.length, 1);
  const target = nodes[0]?.[1].projects?.spec?.targets?.compile;
  assert.ok(target);
  return target;
}

const withFolder = (folder: string) =>
  `emit: ["@acme/emitter"]\noptions: { "@acme/emitter": { emitter-output-dir: "${folder}" } }`;

test.each([
  { name: "an empty file", config: "", outputs: [] },
  {
    name: "the default folder",
    config: 'emit: ["@acme/emitter", second]',
    outputs: ["{projectRoot}/tsp-output/@acme/emitter", "{projectRoot}/tsp-output/second"],
  },
  {
    name: "output-dir",
    config: 'output-dir: "{project-root}/gen"\nemit: ["@acme/emitter"]',
    outputs: ["{projectRoot}/gen/@acme/emitter"],
  },
  {
    name: "a folder of its own",
    config: withFolder("{output-dir}/../openapi/"),
    outputs: ["{projectRoot}/openapi"],
  },
  {
    name: "a folder in another project",
    config: withFolder("{project-root}/../client/gen"),
    outputs: ["{workspaceRoot}/client/gen"],
  },
])("a cached target has the folder of each emitter: $name", async ({ config, outputs }) => {
  const target = await compileTarget(config);
  assert.equal(target.cache, true);
  assert.deepEqual(target.outputs, outputs);
});

test.each([
  { name: "a parent configuration", config: "extends: ../tspconfig.base.yaml" },
  { name: "a local emitter", config: "emit: [./emitter]" },
  { name: "a parameter", config: withFolder("{project-root}/{target}") },
  { name: "an absolute folder", config: withFolder("/srv/gen") },
  { name: "a folder outside the workspace", config: withFolder("{project-root}/../../gen") },
  { name: "the folder of the configuration", config: withFolder("{project-root}") },
  { name: "a folder with sources", config: withFolder("{cwd}/api") },
])("a target has no cache with $name", async ({ config }) => {
  const target = await compileTarget(config);
  assert.equal(target.cache, false);
});

test("the output that Git tracks is no input, and each declared variable is one", async () => {
  const { inputs } = await compileTarget(
    `environment-variables: { API_TITLE: { default: Api } }\n${withFolder("{project-root}/openapi")}`,
  );
  assert.ok(inputs);
  assert.ok(inputs.includes("!{projectRoot}/openapi/**/*"));
  assert.deepEqual(
    inputs.find((input) => typeof input === "object" && "env" in input),
    { env: "API_TITLE" },
  );
});
