# Contributing

Mathematic's AI agents handle implementation and maintenance in this repository.
Please propose changes in a GitHub Discussion before writing code.

## Propose a change

1. [Start a Discussion](https://github.com/mathematic-inc/nx-plugins/discussions/new).
2. Explain the problem and the result you want.
3. Wait for a Mathematic maintainer to review the proposal.

If we accept the proposal, a Mathematic maintainer or one of our agents will
implement it and open the pull request. When Mathematic implements a proposal,
the implementation PR will link to the Discussion and credit its original
author. Reviewing an unsolicited pull request often takes longer than building a
reviewed proposal with our agents, so we review the idea first.

## Keep the plugins generic

A plugin holds no name, path or tool choice of one repository. Make each of them
an option in `nx.json`, with a default that works without it.

A plugin knows only the tool that it is for. A repository joins two tools in its
own `nx.json` and `project.json` files.

No file has a list of all the plugins. The README, tests and options of a plugin
are in its folder, so a new plugin changes no other file.

## Lints and lint tests

hk runs lints, outside Nx, so no plugin here runs hk. A lint that is expensive
enough to need a cache moves out of hk and becomes a target of a plugin. We call
it a lint test, because Nx runs and caches it like a test.

## Pull requests

GitHub limits pull request creation to Mathematic maintainers and repository
collaborators with write, maintain, or admin access, plus authorized maintenance
agents.

## Maintainer setup

Install the pinned tools and dependencies:

```sh
mise install
mise exec -- pnpm install --frozen-lockfile
mise run generate
mise exec -- hk install
```

`mise run generate` writes the settings files of the checking tools. Git ignores
them. Change them in `.toolconfig.pkl`.

The tests also need Cargo. Before opening a pull request, run:

```sh
mise exec -- pnpm run typecheck
mise exec -- pnpm run test
mise exec -- pnpm run audit
mise run check
```

## Release

[Sampo](https://github.com/bruits/sampo) sets the versions. A version is
`YYYY.M.MICRO`.

1. Add a change file, `.sampo/changesets/<name>.md`, to each pull request that
   changes the package:

   ```md
   ---
   npm/@mathematic-inc/nx-plugins: minor
   ---

   Tell a user of the package what changed.
   ```

   `major`, `minor` or `patch` selects only the heading in `CHANGELOG.md`.

2. The `Release` workflow opens a release pull request, and updates it after
   each merge. The pull request sets the version and writes `CHANGELOG.md`.

3. Merge the release pull request. The workflow publishes the package to npm and
   creates the GitHub release.
