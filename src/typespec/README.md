# typespec

Adds `compile` to each folder that has a `tspconfig.yaml`. It runs
`tsp compile .` there. The plugin does not name the project, so the folder also
needs a file that does, such as `package.json`.

If the entry file is not `main.tsp`, name it in `tspconfig.yaml`:

```yaml
kind: project
entrypoint: api/main.tsp
```

A `tspconfig.yaml` that other folders share can have no entry file. List it in
`exclude` of the plugin in `nx.json`.

The target has no cache and no outputs, because only the compiler can tell which
files the emitters write. If a target of another project reads those files, set
`outputs` in `project.json`:

```json
{
  "targets": {
    "compile": { "outputs": ["{projectRoot}/openapi"] }
  }
}
```

To cache the target, also set `cache` and `inputs`, and leave the output out of
`inputs`. On a cache hit, Nx replaces each folder in `outputs`. So keep no file
there that this target does not write.

The plugin has no options.
