# typespec

Adds `compile` to each folder that has a `tspconfig.yaml`. It runs
`tsp compile .` there. The plugin does not name the project, so the folder also
needs a file that does, such as `package.json`.

If the entry file is not `main.tsp`, name it in `tspconfig.yaml`:

```yaml
kind: project
entrypoint: api/main.tsp
```

The plugin reads the output folder of each emitter from `tspconfig.yaml`. Nx
caches the target only if:

- the file has no `extends`,
- the path of each output folder has no variables but `{project-root}`, `{cwd}`,
  `{output-dir}` and `{emitter-name}`,
- each output folder is in the workspace, and holds no `.tsp` file and no
  `tspconfig.yaml` that Git tracks.

On a cache hit, Nx replaces the whole output folder. So keep no file there that
an emitter does not write.

A file outside the project that a `.tsp` file imports by its path is not an
input. Add it to `inputs` of the target.

The plugin has no options.
