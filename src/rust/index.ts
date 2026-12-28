import { posix, relative } from "node:path";

import {
  DependencyType,
  normalizePath,
  type CreateDependencies,
  type CreateNodes,
  type CreateNodesResultArray,
} from "@nx/devkit";
import { z } from "zod";

import { readOptions } from "../options.ts";
import { auditNode } from "./audit.ts";
import { cargoDependencies, cargoTarget, readCargoMetadata, rustEnvironment } from "./cargo.ts";
import { fuzzProjects } from "./fuzz.ts";

const optionsSchema = z.strictObject({
  /** The arguments that each target adds to its Cargo command. */
  args: z
    .partialRecord(z.enum(["build", "check", "lint", "test", "test-docs"]), z.array(z.string()))
    .default({}),
  /** The root of the project that gets the `cargo deny` targets. Without it, the plugin adds none. */
  auditProject: z.string().optional(),
  /** The tags of each fuzz project. */
  fuzzTags: z.array(z.string()).default([]),
});

export const createNodes: CreateNodes = [
  "**/{Cargo.toml,buf.gen.yaml}",
  (allMatchingConfigFiles, pluginOptions, { workspaceRoot }) => {
    const { args, auditProject, fuzzTags } = readOptions("rust", optionsSchema, pluginOptions);
    const env = rustEnvironment(workspaceRoot);
    const { packages, crateNames } = readCargoMetadata(workspaceRoot, env);
    const configFiles = new Set(allMatchingConfigFiles);
    const bufCrates = new Set<string>();
    const dependencies = new Map<string, string[]>();
    const projects = packages.map((crate) => {
      const manifest = normalizePath(relative(workspaceRoot, crate.manifest_path));
      const root = posix.dirname(manifest);
      if (configFiles.has(posix.join(root, "buf.gen.yaml"))) {
        bufCrates.add(crate.name);
      }
      dependencies.set(crate.name, cargoDependencies(crate, crateNames));
      return {
        manifest,
        root,
        name: crate.name,
        hasDocTests: crate.targets.some(({ doctest }) => doctest),
      };
    });

    const nodes: CreateNodesResultArray = projects.map(({ manifest, root, name, hasDocTests }) => {
      // `^generate-proto` stops at the first match on each path. Tests need dev dependencies, which can form cycles.
      const requiredCrates = new Set([name]);
      const generators: string[] = [];
      for (const crate of requiredCrates) {
        if (bufCrates.has(crate)) {
          generators.push(`${crate}:generate-proto`);
        }
        for (const dependency of dependencies.get(crate) ?? []) {
          requiredCrates.add(dependency);
        }
      }
      const target = (
        words: readonly string[],
        targetArgs: readonly string[] = [],
        last: readonly string[] = [],
      ) => cargoTarget(root, ...words, "-p", name, ...targetArgs, ...last);
      return [
        manifest,
        {
          projects: {
            [root]: {
              name,
              metadata: { cargoPackage: name, cargoDependencies: dependencies.get(name) },
              tags: ["rust"],
              targets: {
                "generate-rust-proto": { executor: "nx:noop", dependsOn: generators },
                build: target(["build"], args.build),
                check: target(["check"], args.check),
                lint: target(
                  ["clippy"],
                  ["--all-targets", ...(args.lint ?? [])],
                  ["--", "-D", "warnings"],
                ),
                test: target(["nextest", "run"], args.test),
                // nextest does not run doc tests.
                ...(hasDocTests && { "test-docs": target(["test", "--doc"], args["test-docs"]) }),
              },
            },
          },
        },
      ];
    });
    const fuzzManifests = allMatchingConfigFiles.filter((file) =>
      `/${file}`.endsWith("/fuzz/Cargo.toml"),
    );
    return [
      ...nodes,
      ...(auditProject === undefined ? [] : [auditNode(auditProject, fuzzManifests)]),
      ...fuzzProjects(workspaceRoot, fuzzManifests, env, crateNames, fuzzTags),
    ];
  },
];

export const createDependencies: CreateDependencies = (_options, { projects }) => {
  // `project.json` and `package.json` can give the project of a crate another name.
  const projectNames = new Map<unknown, string>(
    Object.entries(projects).map(([name, { metadata }]) => [metadata?.cargoPackage, name]),
  );
  return Object.entries(projects).flatMap(([source, { metadata }]) => {
    const dependencies: unknown = metadata?.cargoDependencies;
    if (!Array.isArray(dependencies)) {
      return [];
    }
    // Nx caches static edges per file, and the root `Cargo.toml` can change an edge of an unchanged manifest.
    return dependencies.flatMap((crate) => {
      const target = projectNames.get(crate);
      return target === undefined ? [] : [{ source, target, type: DependencyType.implicit }];
    });
  });
};
