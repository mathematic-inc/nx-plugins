import { existsSync } from "node:fs";
import { join } from "node:path";

import type { TargetConfiguration } from "@nx/devkit";
import { z } from "zod";

const packageName = "@mathematic-inc/nx-plugins";
const lockfiles = ["bun.lock", "bun.lockb", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"];

export type Inputs = NonNullable<TargetConfiguration["inputs"]>;

/** A new version of this package can change what a target runs. Nx finds the version only in a lockfile. */
export function packageInputs(workspaceRoot: string): Inputs {
  return lockfiles.some((file) => existsSync(join(workspaceRoot, file)))
    ? [{ externalDependencies: [packageName] }]
    : [];
}

export const runExecutor = `${packageName}:run`;
export const fuzzExecutor = `${packageName}:fuzz`;

/** The inputs of a target. Nx checks the fields of an object. */
export const inputsSchema: z.ZodType<Inputs> = z.array(
  z.custom<Inputs[number]>(
    (input) => typeof input === "string" || (typeof input === "object" && input !== null),
  ),
);

/** Reads the options that `nx.json` gives to a plugin. An error names the plugin and `nx.json`. */
export function readOptions<Schema extends z.ZodType>(
  plugin: string,
  schema: Schema,
  options: unknown,
) {
  const { data, error } = schema.safeParse(options ?? {});
  if (error !== undefined) {
    throw new Error(
      `Wrong options of ${packageName}/${plugin} in nx.json:\n${z.prettifyError(error)}`,
    );
  }
  return data;
}
