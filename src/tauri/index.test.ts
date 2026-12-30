import assert from "node:assert/strict";

import { test } from "vitest";
import { z } from "zod";

import { createNodes } from "./index.ts";

const root = "apps/desktop/src-tauri";

async function commands(options?: unknown) {
  const [node] = await createNodes[1]([`${root}/tauri.conf.json`], options, {
    workspaceRoot: ".",
    nxJsonConfiguration: {},
  });
  const { dev, bundle } = node?.[1].projects?.[root]?.targets ?? {};
  const schema = z.object({ cwd: z.literal(root), command: z.array(z.string()) });
  return [dev, bundle].map((target) => schema.parse(target?.options).command.join(" "));
}

test("the option cli starts each command", async () => {
  assert.deepEqual(await commands(), ["tauri dev", "tauri build"]);
  assert.deepEqual(await commands({ cli: ["cargo", "tauri"] }), [
    "cargo tauri dev",
    "cargo tauri build",
  ]);
});
