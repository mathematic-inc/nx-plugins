import { spawnSync } from "node:child_process";
import { relative } from "node:path";

import {
  DependencyType,
  normalizePath,
  type CreateDependencies,
  type TargetConfiguration,
} from "@nx/devkit";

import { runExecutor, versionOption } from "../options.ts";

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

type Environment = Readonly<NodeJS.ProcessEnv>;

// Stable Cargo reads the metadata if the pinned toolchain is absent, so the graph starts no download.
export function rustEnvironment(workspaceRoot: string): Environment {
  const env: NodeJS.ProcessEnv = { ...process.env, RUSTUP_AUTO_INSTALL: "0" };
  if (
    env.RUSTUP_TOOLCHAIN === undefined &&
    spawnSync("rustup", ["which", "cargo"], { cwd: workspaceRoot, env, stdio: "ignore" }).status !==
      0
  ) {
    env.RUSTUP_TOOLCHAIN = "stable";
  }
  return env;
}

export function readOutput(
  program: string,
  args: readonly string[],
  cwd: string,
  env: Environment,
): string {
  const { error, status, stdout, stderr } = spawnSync(program, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (error !== undefined || status !== 0) {
    const reason = error === undefined ? stderr.trim() : error.message;
    throw new Error(`Cannot run \`${[program, ...args].join(" ")}\` in ${cwd}: ${reason}`);
  }
  return stdout;
}

export function readCargoPackages(cwd: string, env: Environment): readonly CargoPackage[] {
  const args = ["metadata", "--no-deps", "--format-version", "1", "--offline"];
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- The type covers only the fields we read from `Cargo` metadata format 1.
  const { packages }: { packages: CargoPackage[] } = JSON.parse(
    readOutput("cargo", args, cwd, env),
  );
  return packages;
}

export function cargoTarget(cwd: string, ...args: readonly string[]): TargetConfiguration {
  return {
    executor: runExecutor,
    options: { ...versionOption, cwd, command: ["cargo", ...args] },
    cache: false,
  };
}

/** The path of a file or folder from the root of the workspace, as Nx writes it. */
export function workspacePath(workspaceRoot: string, path: string): string {
  return normalizePath(relative(workspaceRoot, path)) || ".";
}

/** The folder of each path dependency. `createDependencies` finds the project of each folder. */
export function cargoDependencies(crate: CargoPackage, workspaceRoot: string): string[] {
  const folders = crate.dependencies.flatMap(({ path }) =>
    path === undefined ? [] : [workspacePath(workspaceRoot, path)],
  );
  return [...new Set(folders)];
}

export const createDependencies: CreateDependencies = (_options, { projects }) => {
  const names = new Map(Object.entries(projects).map(([name, { root }]) => [root, name]));
  return Object.entries(projects).flatMap(([source, { metadata }]) => {
    const folders: unknown = metadata?.cargoDependencies;
    if (!Array.isArray(folders)) {
      return [];
    }
    // Nx caches static edges per file, and the root `Cargo.toml` can change an edge of an unchanged manifest.
    return folders.flatMap((folder: string) => {
      const target = names.get(folder);
      return target === undefined ? [] : [{ source, target, type: DependencyType.implicit }];
    });
  });
};
