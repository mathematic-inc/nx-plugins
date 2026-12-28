import { existsSync } from "node:fs";
import { join } from "node:path";

// https://mise.jdx.dev/configuration.html
const configFiles = [
  "mise.toml",
  "mise.local.toml",
  ".mise.toml",
  ".mise.local.toml",
  "mise/config.toml",
  ".mise/config.toml",
  ".config/mise.toml",
  ".config/mise/config.toml",
  ".config/mise/conf.d",
];

/** The words before each command: `mise exec --` if mise gives the tools of the workspace. */
export function toolPrefix(workspaceRoot: string): readonly string[] {
  return configFiles.some((file) => existsSync(join(workspaceRoot, file)))
    ? ["mise", "exec", "--"]
    : [];
}
