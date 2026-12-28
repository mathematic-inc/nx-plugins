import { posix } from "node:path";

import type { CreateNodes } from "@nx/devkit";
import { z } from "zod";

import { readOptions } from "../options.ts";
import {
  cargoDependencies,
  cargoTarget,
  readCargoPackages,
  rustEnvironment,
  workspacePath,
} from "./cargo.ts";

export { createDependencies } from "./cargo.ts";

const optionsSchema = z.strictObject({
  /** The arguments that each target adds to its Cargo command. */
  args: z
    .partialRecord(z.enum(["build", "check", "lint", "test", "test-docs"]), z.array(z.string()))
    .default({}),
});

export const createNodes: CreateNodes = [
  "**/Cargo.toml",
  (manifests, pluginOptions, { workspaceRoot }) => {
    const { args } = readOptions("rust", optionsSchema, pluginOptions);
    return readCargoPackages(workspaceRoot, rustEnvironment(workspaceRoot)).flatMap((crate) => {
      const { name } = crate;
      const manifest = workspacePath(workspaceRoot, crate.manifest_path);
      // `nx.json` can exclude a crate of the workspace.
      if (!manifests.includes(manifest)) {
        return [];
      }
      const root = posix.dirname(manifest);
      const target = (
        words: readonly string[],
        targetArgs: readonly string[] = [],
        last: readonly string[] = [],
      ) => cargoTarget(root, ...words, "-p", name, ...targetArgs, ...last);
      const targets = {
        build: target(["build"], args.build),
        check: target(["check"], args.check),
        lint: target(["clippy"], ["--all-targets", ...(args.lint ?? [])], ["--", "-D", "warnings"]),
        test: target(["test", "--tests"], args.test),
        // Cargo stops with an error if a crate has no library to take doc tests from.
        ...(crate.targets.some(({ doctest }) => doctest) && {
          "test-docs": target(["test", "--doc"], args["test-docs"]),
        }),
      };
      const metadata = { cargoDependencies: cargoDependencies(crate, workspaceRoot) };
      return [[manifest, { projects: { [root]: { name, metadata, tags: ["rust"], targets } } }]];
    });
  },
];
