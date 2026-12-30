# run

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

A command can be a program of an npm package. `run` looks in the
`node_modules/.bin` folder of `cwd` and of each folder above it, up to the root,
and then in `PATH`. Do not install the same tool with npm and mise: the shell
that starts Nx decides which of the two runs.

A word can hold `{env.NAME}`, `{env.NAME:-default}`, `{tempDir}` and
`{args.NAME}`, which is another option of the target.

`@mathematic-inc/nx-plugins:fuzz` is the same executor with the option
`fuzzSeconds`.
