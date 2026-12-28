import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { test } from "vitest";
import { z } from "zod";

import { createNodes } from "./index.ts";

const secret = { id: "registry", env: "REGISTRY_TOKEN", program: "./with-token" };

/** Runs the command of an image with programs that print their arguments and the secret in place of Docker. */
async function build(options: unknown, secretId = "", env?: Readonly<Record<string, string>>) {
  using folder = mkdtempDisposableSync(join(tmpdir(), "nx-buildx-"));
  const [node] = await createNodes[1](["apps/web/Dockerfile"], options, {
    workspaceRoot: folder.path,
    nxJsonConfiguration: {},
  });
  const image = z
    .object({ command: z.array(z.string()) })
    .parse(node?.[1].projects?.["apps/web"]?.targets?.image?.options);
  const [program = "", ...args] = image.command.map((word) =>
    word.replace("{args.secretId}", secretId),
  );
  const programs = {
    docker: '#!/bin/sh\nprintf "%s\\n" "token=$REGISTRY_TOKEN" "$@"\n',
    "with-token": '#!/bin/sh\nREGISTRY_TOKEN=made exec "$@"\n',
  };
  for (const [name, text] of Object.entries(programs)) {
    writeFileSync(join(folder.path, name), text);
    chmodSync(join(folder.path, name), 0o755);
  }
  const { status, stdout, stderr } = spawnSync(program, args, {
    cwd: folder.path,
    encoding: "utf8",
    env: {
      PATH: `${folder.path}:${process.env.PATH}`,
      REGISTRY_TOKEN: "outside",
      ...(env ?? { IMAGE: "web" }),
    },
  });
  return { status, stderr, lines: stdout.trimEnd().split("\n") };
}

test("an image needs no option", async () => {
  const { status, stderr, lines } = await build(undefined);
  assert.equal(status, 0, stderr);
  assert.deepEqual(lines.slice(1), [
    "buildx",
    "build",
    "--file",
    "apps/web/Dockerfile",
    "--output",
    "type=image,unpack=false,name=web,rewrite-timestamp=true",
    "--build-arg",
    "SOURCE_DATE_EPOCH=0",
    ".",
  ]);
});

test("the options give the platform and the start of the name", async () => {
  const { lines } = await build({
    platform: "linux/arm64",
    namePrefix: "registry.example.com/team/",
  });
  assert.equal(lines[lines.indexOf("--platform") + 1], "linux/arm64");
  assert.ok(
    lines.includes(
      "type=image,unpack=false,name=registry.example.com/team/web,rewrite-timestamp=true",
    ),
  );
});

test("only an image that asks for the secret gets it", async () => {
  const without = await build({ secret });
  assert.equal(without.lines[0], "token=");
  assert.ok(!without.lines.includes("--secret"));
  const { lines } = await build({ secret }, "registry");
  assert.equal(lines[0], "token=made");
  assert.equal(lines[lines.indexOf("--secret") + 1], "id=registry,env=REGISTRY_TOKEN");
});

test("an unknown secret stops the build before Docker starts", async () => {
  for (const options of [undefined, { secret }]) {
    const { status, stderr, lines } = await build(options, "other");
    assert.equal(status, 1);
    assert.match(stderr, /Unknown secretId: other/v);
    assert.deepEqual(lines, [""]);
  }
});

test("each image has its own cache where the value has {image}", async () => {
  const { lines } = await build(undefined, "", {
    IMAGE: "web",
    IMAGE_CACHE_FROM: "type=registry,ref=registry.example.com/{image}:cache",
    IMAGE_CACHE_TO: "type=gha,scope={image}",
  });
  assert.equal(
    lines[lines.indexOf("--cache-from") + 1],
    "type=registry,ref=registry.example.com/web:cache",
  );
  assert.equal(lines[lines.indexOf("--cache-to") + 1], "type=gha,scope=web");
});

test("an image with no name stops the build", async () => {
  const { status, stderr } = await build(undefined, "", { IMAGE: "" });
  assert.notEqual(status, 0);
  assert.match(stderr, /Set the option image of this project/v);
});

test("a value that Bash would expand is an error that names nx.json", async () => {
  await assert.rejects(build({ namePrefix: "$(id)/" }), /nx-plugins\/buildx in nx\.json/v);
});
