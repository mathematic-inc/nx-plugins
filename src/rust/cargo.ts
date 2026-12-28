import { execFileSync, spawnSync } from "node:child_process";
import { dirname } from "node:path";

import type { TargetConfiguration } from "@nx/devkit";

import { runExecutor } from "../options.ts";

export interface CargoPackage {
  readonly name: string;
  readonly manifest_path: string;
  readonly targets: readonly {
    readonly name: string;
    readonly kind: readonly string[];
    readonly doctest: boolean;
  }[];
  readonly dependencies: readonly {
    readonly name: string;
    readonly path?: string;
    readonly kind: "dev" | "build" | null;
  }[];
}

// Stable Cargo reads the metadata if the pinned toolchain is absent, so the graph starts no download.
export function rustEnvironment(workspaceRoot: string) {
  const env: Record<string, string | undefined> = { ...process.env, RUSTUP_AUTO_INSTALL: "0" };
  if (
    env.RUSTUP_TOOLCHAIN === undefined &&
    spawnSync("rustup", ["which", "cargo"], { cwd: workspaceRoot, env, stdio: "ignore" }).status !==
      0
  ) {
    env.RUSTUP_TOOLCHAIN = "stable";
  }
  return env;
}

export function readCargoMetadata(workspaceRoot: string, env = rustEnvironment(workspaceRoot)) {
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- The type covers only the fields we read from `Cargo` metadata format 1.
  const { packages }: { packages: CargoPackage[] } = JSON.parse(
    execFileSync("cargo", ["metadata", "--no-deps", "--format-version", "1", "--offline"], {
      cwd: workspaceRoot,
      env,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    }),
  );
  const crateNames = new Map(packages.map((crate) => [dirname(crate.manifest_path), crate.name]));
  return { packages, crateNames };
}

export function cargoTarget(cwd: string, ...args: readonly string[]): TargetConfiguration {
  return {
    executor: runExecutor,
    options: { cwd, command: ["cargo", ...args] },
    cache: false,
  };
}

export function cargoDependencies(
  crate: CargoPackage,
  crateNames: ReadonlyMap<string, string>,
): string[] {
  const dependencies = new Set<string>();
  for (const { path } of crate.dependencies) {
    if (path === undefined) {
      continue;
    }
    const name = crateNames.get(path);
    if (name !== undefined) {
      dependencies.add(name);
    }
  }
  return [...dependencies];
}
