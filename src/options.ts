import { z } from "zod";

export const packageName = "@mathematic-inc/nx-plugins";

/** A change of the version of this package can change what each target runs. */
export const packageInput = { externalDependencies: [packageName] };

export const runExecutor = `${packageName}:run`;
export const fuzzExecutor = `${packageName}:fuzz`;

/** The inputs of a target, in the forms that Nx takes. */
export const inputsSchema = z.array(
  z.union([
    z.string(),
    z.strictObject({ dependentTasksOutputFiles: z.string(), transitive: z.boolean().optional() }),
    z.strictObject({ env: z.string() }),
    z.strictObject({ externalDependencies: z.array(z.string()) }),
    z.strictObject({ fileset: z.string(), includeIgnored: z.boolean().optional() }),
    z.strictObject({ runtime: z.string() }),
  ]),
);

/** Reads a value that `nx.json` gives to a plugin. An error names the plugin and `nx.json`. */
export function fromNxJson<Value>(plugin: string, subject: string, read: () => Value): Value {
  try {
    return read();
  } catch (error) {
    const reason = error instanceof z.ZodError ? z.prettifyError(error) : String(error);
    throw new Error(`Wrong ${subject} of ${packageName}/${plugin} in nx.json:\n${reason}`, {
      cause: error,
    });
  }
}

export function readOptions<Schema extends z.ZodType>(
  plugin: string,
  schema: Schema,
  options: unknown,
) {
  return fromNxJson(plugin, "options", () => schema.parse(options ?? {}));
}
