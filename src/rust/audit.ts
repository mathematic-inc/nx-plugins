import { posix } from "node:path";

import type { CreateNodesResultArray, TargetConfiguration } from "@nx/devkit";

import { cargoTarget } from "./cargo.ts";

function denyTarget(...manifestArgs: readonly string[]) {
  return cargoTarget(".", "deny", "--log-level", "error", ...manifestArgs, "check");
}

/** Adds the audits of the root workspace and of each fuzz workspace to the project at `root`. */
export function auditNode(
  root: string,
  fuzzManifests: readonly string[],
): CreateNodesResultArray[number] {
  const targets: Record<string, TargetConfiguration> = { "lint-cargo-deny": denyTarget() };
  for (const manifest of fuzzManifests) {
    const name = posix.dirname(manifest).replaceAll("/", "-");
    const manifestArgs = ["--manifest-path", manifest];
    const fetchTarget = `lint-cargo-fetch-${name}`;
    targets[fetchTarget] = cargoTarget(".", "fetch", "--locked", ...manifestArgs);
    targets[`lint-cargo-deny-${name}`] = {
      ...denyTarget(...manifestArgs),
      dependsOn: [fetchTarget],
    };
  }
  return ["Cargo.toml", { projects: { [root]: { targets } } }];
}
