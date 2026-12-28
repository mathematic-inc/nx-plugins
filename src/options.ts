import { readFileSync } from "node:fs";

import type { TargetConfiguration } from "@nx/devkit";
import { z } from "zod";

const packageName = "@mathematic-inc/nx-plugins";
const { version } = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")));

export type Inputs = NonNullable<TargetConfiguration["inputs"]>;

/** Options are part of the cache key, so a new version of this package runs each target again. */
export const versionOption = { pluginVersion: version };

/** Without it, Nx puts each package of the lockfile in the cache key. */
export const noPackages: Inputs = [{ externalDependencies: [] }];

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
