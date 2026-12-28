# @mathematic-inc/nx-plugins

[Nx](https://nx.dev) plugins that infer projects and targets from the files that
your tools already read. Each plugin is generic: what differs between
repositories is an option in `nx.json`.

| Plugin | File that it reads | Targets |
| --- | --- | --- |
| [`rust`](#rust) | `Cargo.toml` | `build`, `check`, `lint`, `test`, `test-docs` |
| [`cargo-fuzz`](#cargo-fuzz) | `fuzz/Cargo.toml` | `fuzz`, `fuzz-<name>`, `fetch-fuzz` |
| [`go`](#go) | `go.mod`, `go.work` | `fmt`, `lint`, `test` |
| [`buf`](#buf) | `buf.gen.yaml` | `generate-proto`, `generate` |
| [`buildx`](#buildx) | `Dockerfile` | `image` |

Each plugin except `buildx` also adds the dependencies between the projects to
the graph.

## Install

```sh
pnpm add --save-dev @mathematic-inc/nx-plugins
```

The package needs Nx 24.1 or a later 24 release, `@nx/devkit` at the version of
Nx, Node.js 24.4 or later, and Linux or macOS. Add the plugins that you need to
`nx.json`:

```json
{
  "plugins": [
    "@mathematic-inc/nx-plugins/go",
    {
      "plugin": "@mathematic-inc/nx-plugins/rust",
      "options": { "args": { "test": ["--locked"] } }
    }
  ]
}
```

A plugin stops with an error that names `nx.json` when an option is unknown or
has a wrong type.

If the root of the workspace has a configuration file of
[mise](https://mise.jdx.dev), each target runs its commands through `mise exec`.
A `.tool-versions` file does not count.
If not, the tools must be on `PATH`. To make the graph, `rust` and `cargo-fuzz`
run the Cargo that is on `PATH`.

## Join tools

A plugin knows only the tool that it is for. Your own `nx.json` and
`project.json` files join it to other tools.

**Another command for a target.** Set it for each project in `targetDefaults` of
`nx.json`. This one tests each crate with
[cargo-nextest](https://nexte.st), which does not run doc tests, so `test-docs`
stays:

```json
{
  "targetDefaults": {
    "test": [
      {
        "filter": { "projects": ["tag:rust"] },
        "options": {
          "command": ["cargo", "nextest", "run", "-p", "{projectName}", "--no-tests=pass"]
        }
      }
    ]
  }
}
```

Nx uses only the first key that matches a project, and an exact name comes before
a pattern. So put all the defaults of the target in the same entry. A crate that
`project.json` renames needs a command of its own. The targets of `buf` and
`cargo-fuzz` have `commands`, so set `commands` to replace those.

**A target of another plugin.** Name it in `dependsOn` of the project. This crate
compiles code that [`buf`](#buf) generates:

```json
{
  "targets": {
    "build": { "dependsOn": ["generate-proto", "^generate-proto"] },
    "test": { "dependsOn": ["generate-proto", "^generate-proto"] }
  }
}
```

A `^` dependency stops at the first project that has the target, and Cargo
compiles a crate and all that it needs in one command. So name each project
behind the first one too: `{ "target": "generate-proto", "projects":
["schema"] }`.

**Another input.** A cached target runs again only when one of its inputs
changes. Add what else your tools read, such as a version in `mise.toml`:
`"inputs": ["...", "{workspaceRoot}/mise.toml"]`. The `...` keeps the inputs of
the plugin. [`rust`](#rust) sets none, so give its targets a full list.

## rust

Adds a project for each package of the Cargo workspace at the root of the Nx
workspace, with the name of the package and the tag `rust`.

| Target | Command |
| --- | --- |
| `build` | `cargo build -p <package>` |
| `check` | `cargo check -p <package>` |
| `lint` | `cargo clippy -p <package> --all-targets -- -D warnings` |
| `test` | `cargo test --tests -p <package>` |
| `test-docs` | `cargo test --doc -p <package>`, if the package can have doc tests |

Each target has no cache until `targetDefaults` or a `project.json` sets one,
because the inputs of a Rust build depend on the repository. List all of them:
`default` and `^default`, the root `Cargo.toml`, `Cargo.lock` and
`rust-toolchain.toml`, and what a build script or a test reads.

| Option | Meaning |
| --- | --- |
| `args` | The arguments that each target adds to its command, by the name of the target |

## cargo-fuzz

Adds a project for each `fuzz/Cargo.toml`, the crate that
[cargo-fuzz](https://github.com/rust-fuzz/cargo-fuzz) makes, with the name of the
package.

| Target | Command |
| --- | --- |
| `fuzz-<name>` | `cargo fuzz run <name>`, for each binary of the crate |
| `fuzz` | All of them |
| `fetch-fuzz` | `cargo fetch --locked`, which each of them needs first |

`--fuzzSeconds` sets the time of each binary, and the default is 30. The commands
run in the `fuzz` folder, so a `rust-toolchain.toml` there can name a nightly
toolchain. The seeds are in `seeds/<name>`, and new inputs go to `corpus/<name>`.

| Option | Meaning |
| --- | --- |
| `tags` | The tags of each project |

## go

Adds a project for each `go.mod`, with the last word of the module path as its
name. If two modules have the same last word, set `name` in the `project.json`
of one.

| Target | Command |
| --- | --- |
| `fmt` | `go fmt ./...` |
| `lint` | `go vet ./...` |
| `test` | `go test -count=1 ./...` |

## buf

Adds `generate-proto` to each folder that has a `buf.gen.yaml`. It runs
`buf generate` for that template, and then for each `buf.gen.*.yaml` beside it.
The plugin does not name the project, so the folder also needs a file that does,
such as `project.json` or `Cargo.toml`.

| Option | Meaning |
| --- | --- |
| `inputs` | The inputs that each `generate-proto` target adds, such as the version of Buf |
| `generators` | What each local generator needs, by the name of its command |

A generator takes `inputs`, `dependsOn` and `project`, which is the project that
builds it:

```json
{
  "plugin": "@mathematic-inc/nx-plugins/buf",
  "options": {
    "generators": {
      "protoc-gen-es": {
        "inputs": [{ "externalDependencies": ["@bufbuild/protoc-gen-es"] }]
      },
      "protoc-gen-example": {
        "project": "protoc-gen-example",
        "dependsOn": ["protoc-gen-example:build"]
      }
    }
  }
}
```

Nx caches the target only if `generators` lists a generator of each plugin in
the template, each input is a folder or a pinned commit, and no output
folder is outside the workspace or holds the template.

## buildx

Adds `image` to each folder that has a `Dockerfile`. The build context is the
root of the workspace. The plugin does not name the project, so the folder also
needs a file that does, such as `project.json`.

| Option | Meaning |
| --- | --- |
| `platform` | The value of `--platform`. Without it, Buildx takes the platform of the builder |
| `namePrefix` | The start of each image's name, such as `registry.example.com/team/` |
| `secret` | A build secret: its `id`, the `env` variable that holds it, and the `program` that sets the variable and then runs its arguments |

A project can set the options `image` (the name of the image; the default is the
name of the folder, and a `Dockerfile` at the root needs one), `stage` (the
stage to build) and `secretId` (the `id` of the secret that the build gets). The
target reads these variables:

| Variable | Meaning |
| --- | --- |
| `IMAGE_OUTPUT` | The value of `--output` before the name. The default is `type=image,unpack=false` |
| `IMAGE_CACHE_FROM`, `IMAGE_CACHE_TO` | The values of `--cache-from` and `--cache-to`. `{image}` in a value becomes the name of the image, so that each image has its own cache |

Each build sets `SOURCE_DATE_EPOCH=0`, so the same content always gives the same
image, and each image has the date 1970-01-01.

## Executor

The targets use the executor `@mathematic-inc/nx-plugins:run`, and your own
targets can use it too. It runs commands with no shell and stops at the first
one that fails.

```json
{
  "executor": "@mathematic-inc/nx-plugins:run",
  "options": {
    "cwd": "{projectRoot}",
    "commands": [
      { "command": ["prepare", "{tempDir}/data"], "forwardAllArgs": false },
      { "command": ["serve", "{tempDir}/data", "{env.PORT:-8080}"] }
    ],
    "tempDir": true
  }
}
```

| Option | Meaning |
| --- | --- |
| `cwd` | The folder of the commands, from the root of the workspace. The default is the root |
| `command` | One command, as a list of words |
| `commands` | The commands, in order, in place of `command`. A command can also have `pipe`, which is the command that reads its output, and `stdout`, which is a file or `false` |
| `env` | The variables of each command |
| `cleanEnv` | Whether the commands get only `PATH`, a temporary `HOME` and `TMPDIR`, and `env` |
| `tempDir` | A temporary folder for `{tempDir}`: `true`, or the path of its parent |
| `continueOnError` | Whether the next command runs after one fails |
| `forwardAllArgs` | Whether the arguments of the caller go to the command. The default is `true` |

A word can hold `{env.NAME}`, `{env.NAME:-default}`, `{tempDir}` and
`{args.NAME}`, which is another option of the target.

`@mathematic-inc/nx-plugins:fuzz` is the same executor with the option
`fuzzSeconds`.

## License

[Apache License 2.0](./LICENSE)
