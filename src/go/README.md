# go

Adds a project for each `go.mod`, with the last word of the module path as its
name, and the dependencies between them. If two modules have the same last word,
set `name` in the `project.json` of one.

| Target | Command |
| --- | --- |
| `fmt` | `go fmt ./...` |
| `lint` | `go vet ./...` |
| `test` | `go test -count=1 ./...` |
