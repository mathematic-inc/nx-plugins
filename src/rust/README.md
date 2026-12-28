# rust

Adds a project for each package of the Cargo workspace at the root of the Nx
workspace, with the name of the package and the tag `rust`, and the
dependencies between them. To make the graph, it runs the Cargo that is on
`PATH`.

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
