import assert from "node:assert/strict";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { test } from "vitest";

import { createNodes } from "./index.ts";

const options = {
  project: "checks",
  groupsFile: "checks/steps.json",
  inputs: ["hkConfig"],
  skipSteps: ["gofmt"],
};
const group = {
  target: "lint-shell",
  steps: ["shellcheck", "shfmt"],
  inputs: ["{workspaceRoot}/**/*.sh"],
};

async function inferProjects(pluginOptions: unknown, groups: unknown = [group]) {
  using directory = mkdtempDisposableSync(join(tmpdir(), "nx-hk-"));
  const workspaceRoot = directory.path;
  mkdirSync(join(workspaceRoot, "checks"));
  writeFileSync(join(workspaceRoot, "checks/project.json"), "{}");
  writeFileSync(join(workspaceRoot, "checks/steps.json"), JSON.stringify(groups));
  const context = { workspaceRoot, nxJsonConfiguration: {} };
  const nodes = await createNodes[1](["hk.pkl"], pluginOptions, context);
  return nodes.map(([, node]) => node.projects);
}

test("the options give the project, the file of the groups and the steps that the live check skips", async () => {
  const [projects] = await inferProjects(options);
  const targets = projects?.checks?.targets;
  assert.deepEqual(
    {
      inputs: targets?.["lint-shell"]?.inputs,
      live: targets?.["lint-hk-live"]?.options as unknown,
    },
    {
      inputs: [
        "hkConfig",
        { externalDependencies: ["@mathematic-inc/nx-plugins"] },
        "{workspaceRoot}/checks/steps.json",
        "{workspaceRoot}/**/*.sh",
      ],
      live: {
        cwd: ".",
        command: [
          "hk",
          "check",
          "--all",
          ...["gofmt", "shellcheck", "shfmt"].flatMap((step) => ["--skip-step", step]),
        ],
      },
    },
  );
});

test("a wrong or missing option is an error that names nx.json", async () => {
  const wrongOptions = [
    undefined,
    { ...options, project: undefined },
    { ...options, project: "check" },
    { ...options, groupsFile: "steps.json" },
    { ...options, skipSteps: "gofmt" },
    { ...options, skip: [] },
  ];
  await Promise.all(
    wrongOptions.map((wrong) =>
      assert.rejects(inferProjects(wrong), /nx-plugins\/hk in nx\.json/v),
    ),
  );
});

test("a group with no step or with an unknown field is an error that names the file", async () => {
  await assert.rejects(
    inferProjects(options, [{ ...group, steps: [] }]),
    /checks\/steps\.json[^]*at \[0\]\.steps/v,
  );
  await assert.rejects(
    inferProjects(options, [{ ...group, input: [] }]),
    /checks\/steps\.json[^]*"input"/v,
  );
});
