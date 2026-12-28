# cargo-fuzz

Adds a project for each `fuzz/Cargo.toml`, the crate that
[cargo-fuzz](https://github.com/rust-fuzz/cargo-fuzz) makes, with the name of the
package, and the dependencies on the crates of the workspace. To make the graph,
it runs the Cargo that is on `PATH`.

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
