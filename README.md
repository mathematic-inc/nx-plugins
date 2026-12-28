# @mathematic-inc/nx-plugins

[Nx](https://nx.dev) plugins that infer projects and targets from the files that
your tools already read. Each plugin is generic: what differs between
repositories is an option in `nx.json`.

| Plugin | File that it reads | Targets |
| --- | --- | --- |
| [`rust`](#rust) | `Cargo.toml` | `build`, `check`, `lint`, `test`, `test-docs`, `fuzz` |
| [`go`](#go) | `go.mod`, `go.work` | `fmt`, `lint`, `test` |
| [`buf`](#buf) | `buf.gen.yaml` | `generate-proto`, `generate` |
| [`buildx`](#buildx) | `Dockerfile` | `image` |
| [`hk`](#hk) | `hk.pkl` | One target for each group of steps, `lint-hk-live` |

`rust`, `go` and `buf` also add the dependencies between the projects to the
graph.

## Install

```sh
pnpm add --save-dev @mathematic-inc/nx-plugins
```

The package needs Nx 24.1 or later and Node.js 24.4 or later. Add the plugins
that you need to `nx.json`:

```json
{
  "plugins": [
    "@mathematic-inc/nx-plugins/rust",
    {
      "plugin": "@mathematic-inc/nx-plugins/go",
      "options": { "lintInputs": ["{workspaceRoot}/.golangci.yml"] }
    }
  ]
}
```

A plugin knows only the tool that it is for. When a target needs the target of
another plugin, declare it in the `project.json` of the project. For example, a
crate that compiles code from Buf declares it like this:

```json
{
  "targets": {
    "build": { "dependsOn": ["generate-proto", "^generate-proto"] }
  }
}
```

A `^` dependency stops at the first project that has the target, and Cargo
compiles a crate and all that it needs in one command. So name each project
behind the first one too: `{ "target": "generate-proto", "projects":
["schema"] }`.

A plugin stops with an error that names `nx.json` when an option is unknown or
has a wrong type. To change one target of one project, set it in the
`project.json` of the project.

If the root of the workspace has a configuration file of
[mise](https://mise.jdx.dev), each command runs through `mise exec`. If not, the
tools must be on `PATH`.

## rust

Adds a project for each package of the Cargo workspace at the root of the Nx
workspace, with the name of the package and the tag `rust`.

| Target | Command |
| --- | --- |
| `build` | `cargo build -p <package>` |
| `check` | `cargo check -p <package>` |
| `lint` | `cargo clippy -p <package> --all-targets -- -D warnings` |
| `test` | `cargo nextest run -p <package>` |
| `test-docs` | `cargo test --doc -p <package>`, if the package can have doc tests |

Each target has no cache until `targetDefaults` or a `project.json` sets one,
because the inputs of a Rust build depend on the repository.

| Option | Meaning |
| --- | --- |
| `args` | The arguments that `build`, `check`, `lint`, `test` or `test-docs` adds to its command, by the name of the target |
| `fuzzTags` | The tags of each fuzz project |

A `fuzz/Cargo.toml` is a project with one `fuzz-<name>` target for each binary
of [cargo-fuzz](https://github.com/rust-fuzz/cargo-fuzz). `fuzz` runs all of
them. `--fuzzSeconds` sets the time of each one, and the default is 30. The seeds
are in `fuzz/seeds/<name>`, and new inputs go to `fuzz/corpus/<name>`.

## go

Adds a project for each `go.mod`, with the last word of the module path as its
name.

| Target | Command |
| --- | --- |
| `fmt` | `golangci-lint fmt ./...` |
| `lint` | The format check, `go vet ./...` and `golangci-lint run ./...` |
| `test` | `go test -count=1 ./...` |

| Option | Meaning |
| --- | --- |
| `lintInputs` | The inputs that `lint` adds, such as the root configuration of golangci-lint |
| `testInputs` | The inputs that `test` adds |

## buf

Adds `generate-proto` to each folder that has a `buf.gen.yaml`. It runs
`buf generate` for that template, and then for each `buf.gen.*.yaml` beside it.
The plugin does not name the project, so the folder also needs a file that does,
such as `project.json` or `Cargo.toml`.

| Option | Meaning |
| --- | --- |
| `inputs` | The inputs of each `generate-proto` target |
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
name of the folder), `stage` (the stage to build) and `secretId` (the `id` of
the secret that the build gets). The target reads these variables:

| Variable | Meaning |
| --- | --- |
| `IMAGE_OUTPUT` | The value of `--output` before the name. The default is `type=image,unpack=false` |
| `IMAGE_CACHE_FROM`, `IMAGE_CACHE_TO` | The values of `--cache-from` and `--cache-to` before the name |

## hk

Adds one cached target for each group of [hk](https://hk.jdx.dev) steps to one
project, so that Nx runs only the checks that a change can break. `lint-hk-live`
runs each step that no group has, with no cache.

| Option | Meaning |
| --- | --- |
| `project` | The root of the project that gets the targets. It has a `project.json` |
| `groupsFile` | The path of the file of the groups |
| `inputs` | The inputs of each group. The default is `hk.pkl` and `.hk/**/*` at the root |
| `skipSteps` | The steps of no group that `lint-hk-live` skips too |

The file of the groups is a JSON list:

```json
[
  {
    "target": "lint-shell",
    "steps": ["shellcheck", "shfmt"],
    "inputs": ["{workspaceRoot}/**/*.sh"]
  }
]
```

A group can also have `env`, `dependsOn` and `metadata`.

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
| `cwd` | The folder of the commands, from the root of the workspace |
| `command` | One command, as a list of words |
| `commands` | The commands, in order. A command can also have `pipe`, which is the command that reads its output, and `stdout`, which is a file or `false` |
| `env` | The variables of each command |
| `cleanEnv` | Whether the commands get only `PATH`, a temporary `HOME` and `env` |
| `tempDir` | A temporary folder for `{tempDir}`: `true`, or the path of its parent |
| `continueOnError` | Whether the next command runs after one fails |
| `forwardAllArgs` | Whether the arguments of the caller go to the command. The default is `true` |

A word can hold `{env.NAME}`, `{env.NAME:-default}`, `{tempDir}` and
`{args.NAME}`, which is another option of the target.

`@mathematic-inc/nx-plugins:fuzz` is the same executor with the option
`fuzzSeconds`.

## License

[Apache License 2.0](./LICENSE)
