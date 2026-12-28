import { join, posix } from "node:path";

import type { CreateNodes, CreateNodesResultArray, TargetConfiguration } from "@nx/devkit";
import { z } from "zod";

import { fuzzExecutor, readOptions } from "../options.ts";
import {
  cargoDependencies,
  cargoTarget,
  readCargoPackages,
  readOutput,
  rustEnvironment,
  workspacePath,
  type CargoPackage,
} from "../rust/cargo.ts";

export { createDependencies } from "../rust/cargo.ts";

const optionsSchema = z.strictObject({
  /** The tags of each project. */
  tags: z.array(z.string()).default([]),
});

function fuzzTarget(cwd: string, name: string, host: string): TargetConfiguration {
  // libFuzzer writes new inputs to the first directory, and it fails if one is absent.
  const directories = [`corpus/${name}`, `seeds/${name}`];
  return {
    executor: fuzzExecutor,
    cache: false,
    parallelism: false,
    dependsOn: ["fetch-fuzz"],
    options: {
      cwd,
      fuzzSeconds: 30,
      env: { CARGO_NET_OFFLINE: "true" },
      commands: [
        { command: ["mkdir", "-p", ...directories], forwardAllArgs: false },
        {
          command: [
            "cargo",
            "fuzz",
            "run",
            "--target",
            host,
            "--fuzz-dir",
            ".",
            name,
            ...directories,
            "--",
            "-max_total_time={args.fuzzSeconds}",
          ],
          forwardAllArgs: false,
        },
      ],
    },
  };
}

// A throw stops every Nx command. A skip lets a run of the fuzz targets pass.
function invalidTargets(message: string): Record<string, TargetConfiguration> {
  return {
    fuzz: {
      executor: "nx:run-commands",
      cache: false,
      options: {
        forwardAllArgs: false,
        command: "printf '%s\\n' \"$FUZZ_ERROR\" >&2; exit 1",
        env: { FUZZ_ERROR: message },
      },
    },
  };
}

function fuzzTargets(root: string, bins: readonly string[], host: string) {
  const targets: Record<string, TargetConfiguration> = {
    fuzz: { executor: "nx:noop", dependsOn: [{ target: "fuzz-*", params: "forward" }] },
    "fetch-fuzz": cargoTarget(root, "fetch", "--locked", "--target", host),
  };
  for (const name of bins) {
    targets[`fuzz-${name}`] = fuzzTarget(root, name, host);
  }
  return targets;
}

export const createNodes: CreateNodes = [
  "**/fuzz/Cargo.toml",
  (manifests, pluginOptions, { workspaceRoot }) => {
    const { tags } = readOptions("cargo-fuzz", optionsSchema, pluginOptions);
    if (manifests.length === 0) {
      return [];
    }
    const env = rustEnvironment(workspaceRoot);
    // The Linux `cargo-fuzz` binary targets `musl` by default. The sanitizer needs the host's dynamic `libc`.
    const host = /^host: (\S+)/mv.exec(readOutput("rustc", ["-vV"], workspaceRoot, env))?.[1];
    if (host === undefined) {
      throw new Error("rustc -vV reported no host triple. Check the active Rust toolchain.");
    }

    return manifests.map((manifest): CreateNodesResultArray[number] => {
      const root = posix.dirname(manifest);
      let crate: CargoPackage | undefined;
      let targets = invalidTargets(
        `Cargo cannot read ${manifest}. Run \`cargo metadata --manifest-path ${manifest}\` to see the error.`,
      );
      try {
        // A fuzz crate has its own Cargo workspace, or it is a member of another one.
        crate = readCargoPackages(join(workspaceRoot, root), env).find(
          ({ manifest_path: path }) => workspacePath(workspaceRoot, path) === manifest,
        );
        const bins = crate?.targets.filter(({ kind }) => kind.includes("bin")) ?? [];
        targets =
          bins.length === 0
            ? invalidTargets(`${manifest} has no fuzz targets. Add a [[bin]] target.`)
            : fuzzTargets(
                root,
                bins.map(({ name }) => name),
                host,
              );
      } catch {
        // The target `fuzz` gives the error.
      }
      const metadata = crate && { cargoDependencies: cargoDependencies(crate, workspaceRoot) };
      return [
        manifest,
        { projects: { [root]: { name: crate?.name ?? root, tags, metadata, targets } } },
      ];
    });
  },
];
