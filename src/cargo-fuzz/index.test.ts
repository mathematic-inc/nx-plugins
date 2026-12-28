import assert from "node:assert/strict";
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { test } from "vitest";
import { z } from "zod";

import { createNodes } from "./index.ts";

const crate = (name: string) =>
  `[package]\nname = "${name}"\nversion = "0.0.0"\nedition = "2024"\n`;
const bin = '[dependencies]\nreader = { path = ".." }\n[[bin]]\nname = "read"\npath = "read.rs"\n';

async function inferProject(files: Readonly<Record<string, string>>) {
  using directory = mkdtempDisposableSync(join(realpathSync(tmpdir()), "nx-fuzz-"));
  const workspaceRoot = directory.path;
  const workspaceFiles = { "src/lib.rs": "", "fuzz/read.rs": "", ...files };
  for (const [file, text] of Object.entries(workspaceFiles)) {
    const path = join(workspaceRoot, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  const [node] = await createNodes[1](
    ["fuzz/Cargo.toml"],
    { tags: ["type:test"] },
    { workspaceRoot, nxJsonConfiguration: {} },
  );
  return node?.[1].projects?.fuzz;
}

test("a fuzz crate is a project, with its own workspace or as a member of the root one", async () => {
  for (const files of [
    {
      "Cargo.toml": `[workspace]\n${crate("reader")}`,
      "fuzz/Cargo.toml": `[workspace]\n${crate("reader-fuzz")}${bin}`,
    },
    {
      "Cargo.toml": `[workspace]\nmembers = ["fuzz"]\n${crate("reader")}`,
      "fuzz/Cargo.toml": `${crate("reader-fuzz")}${bin}`,
    },
  ]) {
    const project = await inferProject(files);
    assert.equal(project?.name, "reader-fuzz");
    assert.deepEqual(project.tags, ["type:test"]);
    assert.deepEqual(project.metadata, { cargoDependencies: ["."] });
    assert.deepEqual(Object.keys(project.targets ?? {}), ["fuzz", "fetch-fuzz", "fuzz-read"]);
  }
});

test("a fuzz crate whose toolchain is absent keeps its name and its targets", async () => {
  const project = await inferProject({
    "Cargo.toml": `[workspace]\n${crate("reader")}`,
    "fuzz/Cargo.toml": `[workspace]\n${crate("reader-fuzz")}${bin}`,
    "fuzz/rust-toolchain.toml": '[toolchain]\nchannel = "nightly-2020-01-01"\n',
  });
  assert.equal(project?.name, "reader-fuzz");
  assert.ok(project.targets?.["fuzz-read"]);
});

test("a fuzz crate that Cargo cannot read has a target that gives the error", async () => {
  const project = await inferProject({ "Cargo.toml": "", "fuzz/Cargo.toml": "[package" });
  const { env } = z
    .object({ env: z.object({ FUZZ_ERROR: z.string() }) })
    .parse(project?.targets?.fuzz?.options);
  assert.match(env.FUZZ_ERROR, /^Cannot run `cargo metadata [^]*: error: /v);
});
