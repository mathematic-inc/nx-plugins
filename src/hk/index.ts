import { accessSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { CreateNodes, TargetConfiguration } from "@nx/devkit";
import { z } from "zod";

import { fromNxJson, inputsSchema, packageInput, readOptions, runExecutor } from "../options.ts";

const optionsSchema = z.strictObject({
  /** The root of the project that gets the targets. It has a `project.json`. */
  project: z.string(),
  /** The file of the groups of steps, by its path from the root of the workspace. */
  groupsFile: z.string(),
  /** The inputs of each group: the files of hk's configuration, and the version of hk. */
  inputs: inputsSchema.default(["{workspaceRoot}/hk.pkl", "{workspaceRoot}/.hk/**/*"]),
  /** The steps of no group that `lint-hk-live` skips too. */
  skipSteps: z.array(z.string()).default([]),
});

const groupsSchema = z.array(
  z.strictObject({
    target: z.string(),
    // With no step, `hk check` runs each step.
    steps: z.array(z.string()).min(1),
    inputs: inputsSchema,
    env: z.record(z.string(), z.string()).optional(),
    dependsOn: z.array(z.string()).optional(),
    metadata: z.strictObject({ description: z.string() }).optional(),
  }),
);

export const createNodes: CreateNodes = [
  "hk.pkl",
  (files, options, { workspaceRoot }) => {
    const {
      project,
      groupsFile,
      inputs: configInputs,
      skipSteps,
    } = readOptions("hk", optionsSchema, options);
    // Nx gives a root with no project an error that does not name `nx.json`.
    fromNxJson("hk", `option "project", ${project},`, () => {
      accessSync(join(workspaceRoot, project, "project.json"));
    });
    const groups = fromNxJson("hk", `file of the option "groupsFile", ${groupsFile},`, () =>
      groupsSchema.parse(JSON.parse(readFileSync(join(workspaceRoot, groupsFile), "utf8"))),
    );
    return files.map((file) => {
      const targets: Record<string, TargetConfiguration> = {};
      const skippedSteps = [...skipSteps];
      for (const { target, steps, inputs, env, dependsOn, metadata } of groups) {
        skippedSteps.push(...steps);
        targets[target] = {
          cache: true,
          executor: runExecutor,
          options: {
            cwd: ".",
            command: ["hk", "check", "--all", ...steps.flatMap((step) => ["--step", step])],
            env,
          },
          inputs: [...configInputs, packageInput, `{workspaceRoot}/${groupsFile}`, ...inputs],
          outputs: [],
          dependsOn,
          metadata,
        };
      }
      targets["lint-hk-live"] = {
        cache: false,
        executor: runExecutor,
        options: {
          cwd: ".",
          command: [
            "hk",
            "check",
            "--all",
            ...skippedSteps.flatMap((step) => ["--skip-step", step]),
          ],
        },
        inputs: ["{workspaceRoot}/**/*"],
      };
      return [file, { projects: { [project]: { targets } } }];
    });
  },
];
