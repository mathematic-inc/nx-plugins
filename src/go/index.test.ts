import assert from "node:assert/strict";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { DependencyType, type FileMap, type ProjectConfiguration } from "@nx/devkit";
import { test } from "vitest";

import { createDependencies, createNodes } from "./index.ts";

async function resolveEdges(files: Readonly<Record<string, string>>) {
  using directory = mkdtempDisposableSync(join(tmpdir(), "nx-go-"));
  const workspaceRoot = directory.path;
  const fileMap: FileMap = { projectFileMap: {}, nonProjectFiles: [] };
  const projects: Record<string, ProjectConfiguration> = {};
  for (const [file, text] of Object.entries(files)) {
    const path = join(workspaceRoot, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    if (posix.basename(file) === "go.mod") {
      const root = posix.dirname(file);
      const name = posix.basename(root);
      projects[name] = { root };
      fileMap.projectFileMap[name] = [{ file, hash: "" }];
    } else {
      fileMap.nonProjectFiles.push({ file, hash: "" });
    }
  }
  const dependencies = await createDependencies(undefined, {
    workspaceRoot,
    nxJsonConfiguration: {},
    projects,
    fileMap,
    filesToProcess: fileMap,
    externalNodes: {},
  });
  return dependencies;
}

const edge = (source: string, target: string) => ({
  source,
  target,
  type: DependencyType.implicit,
});

test("a requirement that a local replacement gives is an edge, in each form of go.mod", async () => {
  const dependencies = await resolveEdges({
    "services/api/go.mod": `module example.test/api // the API

require example.test/single v0.0.0

require ( // local modules
  example.test/block v0.0.0
  "example.test/quoted" v0.0.0 // indirect
  // example.test/comment v0.0.0
  example.test/remote v1.0.0
  example.test/registry v1.0.0
)

replace example.test/single => ../../libs/single
replace (
  example.test/block v0.0.0 => ../../libs/block/
  example.test/quoted => "../../libs/quoted"
  example.test/comment => ../../libs/comment
  example.test/remote => example.test/registry v1.0.0
)
`,
    "libs/single/go.mod": "module example.test/single\n",
    "libs/block/go.mod": "module example.test/block\n",
    "libs/quoted/go.mod": "module example.test/quoted\n",
    "libs/comment/go.mod": "module example.test/comment\n",
    "libs/registry/go.mod": "module example.test/registry\n",
  });
  assert.deepEqual(dependencies, [
    edge("api", "single"),
    edge("api", "block"),
    edge("api", "quoted"),
  ]);
});

test("go.work gives the modules that it uses or replaces to the modules that it uses", async () => {
  const requirements = "require (\n  example.test/used v0.0.0\n  example.test/replaced v0.0.0\n)\n";
  const dependencies = await resolveEdges({
    "go.work": `use (
  ./api
  used
)
replace (
  example.test/used v0.0.0 => ./other
  example.test/replaced => ./replaced
)
`,
    "api/go.mod": `module example.test/api\n${requirements}replace example.test/replaced => ../other\n`,
    "outside/go.mod": `module example.test/outside\n${requirements}`,
    "used/go.mod": "module example.test/used\n",
    "replaced/go.mod": "module example.test/replaced\n",
    "other/go.mod": "module example.test/used\n",
  });
  assert.deepEqual(dependencies, [edge("api", "used"), edge("api", "replaced")]);
});

async function inferProject(
  options?: unknown,
  modulePath = "example.test/api",
  files: readonly string[] = [],
) {
  using directory = mkdtempDisposableSync(join(tmpdir(), "nx-go-"));
  const workspaceRoot = directory.path;
  mkdirSync(join(workspaceRoot, "services/api"), { recursive: true });
  writeFileSync(join(workspaceRoot, "services/api/go.mod"), `module ${modulePath}\n`);
  for (const file of files) {
    writeFileSync(join(workspaceRoot, file), "");
  }
  const context = { workspaceRoot, nxJsonConfiguration: {} };
  const [node] = await createNodes[1](["services/api/go.mod"], options, context);
  return node?.[1].projects?.["services/api"];
}

test("the module path names the project, without a major version", async () => {
  assert.equal((await inferProject(undefined, "example.test/mail"))?.name, "mail");
  assert.equal((await inferProject(undefined, "example.test/mail/v2"))?.name, "mail");
});

test("the version of this package is an input only if a lockfile gives it", async () => {
  const input = { externalDependencies: ["@mathematic-inc/nx-plugins"] };
  const inputs = async (files?: readonly string[]) =>
    (await inferProject(undefined, undefined, files))?.targets?.test?.inputs ?? [];
  assert.ok(!(await inputs()).some((value) => isDeepStrictEqual(value, input)));
  assert.ok((await inputs(["yarn.lock"])).some((value) => isDeepStrictEqual(value, input)));
});
