import { execFileSync } from "node:child_process";
import { join, posix } from "node:path";

import type { CreateNodesResultArray, TargetConfiguration } from "@nx/devkit";

import { fuzzExecutor } from "../options.ts";
import { cargoDependencies, cargoTarget, readCargoMetadata, type CargoPackage } from "./cargo.ts";

function fuzzTarget(root: string, name: string, host: string): TargetConfiguration {
  // libFuzzer writes new inputs to the first directory.
  const corpus = `${root}/corpus/${name}`;
  const targetDir = process.env.CARGO_TARGET_DIR ?? "";
  return {
    executor: fuzzExecutor,
    cache: false,
    parallelism: false,
    dependsOn: ["fetch-fuzz"],
    options: {
      cwd: ".",
      fuzzSeconds: 30,
      env: { CARGO_NET_OFFLINE: "true", CARGO_TARGET_DIR: targetDir === "" ? "target" : targetDir },
      commands: [
        { command: ["mkdir", "-p", corpus], forwardAllArgs: false },
        {
          command: [
            "cargo",
            "fuzz",
            "run",
            "--target",
            host,
            "--fuzz-dir",
            root,
            name,
            corpus,
            `${root}/seeds/${name}`,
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
function invalidFuzzProject(
  manifest: string,
  root: string,
  message: string,
  tags: readonly string[],
  name = root,
): CreateNodesResultArray[number] {
  const fuzz: TargetConfiguration = {
    executor: "nx:run-commands",
    cache: false,
    options: {
      forwardAllArgs: false,
      command: "printf '%s\\n' \"$FUZZ_ERROR\" >&2; exit 1",
      env: { FUZZ_ERROR: message },
    },
  };
  return [manifest, { projects: { [root]: { name, tags: [...tags], targets: { fuzz } } } }];
}

export function fuzzProjects(
  workspaceRoot: string,
  manifests: readonly string[],
  env: Readonly<NodeJS.ProcessEnv>,
  crateNames: ReadonlyMap<string, string>,
  tags: readonly string[],
): CreateNodesResultArray {
  if (manifests.length === 0) {
    return [];
  }
  // The Linux `cargo-fuzz` binary targets `musl` by default. The sanitizer needs the host's dynamic `libc`.
  const version = execFileSync("rustc", ["-vV"], { cwd: workspaceRoot, env, encoding: "utf8" });
  const host = /^host: (\S+)/mv.exec(version)?.[1];
  if (host === undefined) {
    throw new Error("rustc -vV reported no host triple. Check the active Rust toolchain.");
  }

  const nodes: CreateNodesResultArray = [];
  for (const manifest of manifests) {
    const root = posix.dirname(manifest);
    // Each fuzz crate has its own Cargo workspace.
    let crate: CargoPackage | undefined;
    try {
      crate = readCargoMetadata(join(workspaceRoot, root), env).packages[0];
    } catch {
      const message = `Cargo cannot read ${manifest}. Run \`cargo metadata --manifest-path ${manifest}\` to see the error.`;
      nodes.push(invalidFuzzProject(manifest, root, message, tags));
      continue;
    }
    const bins = crate?.targets.filter(({ kind }) => kind.includes("bin")) ?? [];
    if (crate === undefined || bins.length === 0) {
      const message = `${manifest} has no fuzz targets. Add a [[bin]] target.`;
      nodes.push(invalidFuzzProject(manifest, root, message, tags, crate?.name));
      continue;
    }

    const targets: Record<string, TargetConfiguration> = {
      fuzz: { executor: "nx:noop", dependsOn: [{ target: "fuzz-*", params: "forward" }] },
      "fetch-fuzz": cargoTarget(
        ".",
        "fetch",
        "--locked",
        "--manifest-path",
        manifest,
        "--target",
        host,
      ),
    };
    for (const { name } of bins) {
      targets[`fuzz-${name}`] = fuzzTarget(root, name, host);
    }
    const metadata = { cargoDependencies: cargoDependencies(crate, crateNames) };
    nodes.push([
      manifest,
      { projects: { [root]: { name: crate.name, tags: [...tags], metadata, targets } } },
    ]);
  }
  return nodes;
}
