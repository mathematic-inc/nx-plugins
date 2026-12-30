# @mathematic-inc/nx-plugins

[Nx](https://nx.dev) plugins that infer projects and targets from the files that
your tools already read. Each plugin is generic: what differs between
repositories is an option in `nx.json`.

Each folder of [`src`](./src) is one plugin, with a README that names its files,
targets and options. The folder [`run`](./src/run) holds the executor of the
targets, which your own targets can use too.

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
If not, the tools must be on `PATH`. A tool can also come from an npm package that
the project, or a folder above it, installs.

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
`project.json` renames needs a command of its own. If a target has
`commands`, set `commands` to replace them.

**A target of another plugin.** Name it in `dependsOn` of the project. This crate
compiles generated code:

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
the plugin. A target that has none needs a full list.

## License

[Apache License 2.0](./LICENSE)
