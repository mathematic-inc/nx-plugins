# tauri

Adds these targets to each folder that has a `tauri.conf.json`,
`tauri.conf.json5` or `Tauri.toml`. The plugin does not name the project, so the
folder also needs a file that does, such as `project.json`.

| Target | Command |
| --- | --- |
| `dev` | `tauri dev` |
| `bundle` | `tauri build` |

Tauri itself runs `beforeDevCommand` and `beforeBuildCommand`. No target has a
cache, because the inputs of a Rust build depend on the repository.

| Option | Meaning |
| --- | --- |
| `cli` | The command that starts the CLI of Tauri, as a list of words. The default is `["tauri"]`, the program of `@tauri-apps/cli`. For the crate `tauri-cli`, set `["cargo", "tauri"]` |

A command runs in the folder of the configuration file. If only a folder below it
installs `@tauri-apps/cli`, set the path of the program, such as
`["frontend/node_modules/.bin/tauri"]`.
