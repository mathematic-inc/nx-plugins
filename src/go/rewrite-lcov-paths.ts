import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";

// The executor sets NX_WORKSPACE_ROOT. gcov2lcov finds a root only by a `.git` folder, and in a linked worktree `.git`
// is a file.
const { NX_WORKSPACE_ROOT: workspaceRoot } = process.env;
const file = process.argv.at(-1);
if (workspaceRoot === undefined || file === undefined) {
  throw new Error("Set NX_WORKSPACE_ROOT and give the LCOV report.");
}

const root = realpathSync(workspaceRoot);
const report = readFileSync(file, "utf8");
// A module with no statement has an empty report.
if (report !== "" && !report.trimEnd().endsWith("end_of_record")) {
  throw new Error(`Check the LCOV format in ${file}.`);
}
writeFileSync(
  file,
  report.replaceAll(/^SF:([^\r\n]*)$/gmv, (_, source: string) => {
    const path = source === "" ? "" : relative(root, realpathSync(source));
    if (path === "" || isAbsolute(path) || path.split(sep)[0] === "..") {
      throw new Error(`Use a source path in the workspace. Check "SF:${source}".`);
    }
    return `SF:${path.replaceAll(sep, "/")}`;
  }),
);
