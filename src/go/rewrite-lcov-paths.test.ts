import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { test } from "vitest";

const script = join(import.meta.dirname, "rewrite-lcov-paths.ts");

/** Runs the script on a report whose source is in the workspace, through a link to it, or outside it. */
function rewrite(report: (paths: Readonly<{ link: string; outside: string }>) => string) {
  using folder = mkdtempDisposableSync(join(tmpdir(), "lcov-"));
  const root = join(folder.path, "workspace");
  const link = join(folder.path, "link");
  const outside = join(folder.path, "outside.go");
  const file = join(folder.path, "lcov.info");
  mkdirSync(join(root, "go"), { recursive: true });
  writeFileSync(join(root, "go/main.go"), "");
  writeFileSync(outside, "");
  symlinkSync(root, link, "junction");
  writeFileSync(file, report({ link, outside }));
  const env = { ...process.env, NX_WORKSPACE_ROOT: root };
  const { status, stderr } = spawnSync(process.execPath, [script, file], { encoding: "utf8", env });
  return { status, stderr, report: readFileSync(file, "utf8") };
}

test("the rewrite makes source paths relative to the workspace through a symbolic link", () => {
  const result = rewrite(({ link }) => `SF:${join(link, "go/main.go")}\nDA:1,2\nend_of_record\n`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.report, "SF:go/main.go\nDA:1,2\nend_of_record\n");
});

test("the rewrite rejects a source outside the workspace", () => {
  const result = rewrite(({ outside }) => `SF:${outside}\nend_of_record\n`);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /source path in the workspace/v);
});

test("the rewrite rejects a report that ends in a record", () => {
  const result = rewrite(({ link }) => `SF:${join(link, "go/main.go")}\nDA:1,2\n`);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Check the LCOV format/v);
});
