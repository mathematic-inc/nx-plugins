# buf

Adds `generate-proto` to each folder that has a `buf.gen.yaml`. It runs
`buf generate` for that template, and then for each `buf.gen.*.yaml` beside it.
It also adds the dependencies on the projects that build the generators. The
plugin does not name the project, so the folder also needs a file that does, such
as `project.json` or `Cargo.toml`.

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
