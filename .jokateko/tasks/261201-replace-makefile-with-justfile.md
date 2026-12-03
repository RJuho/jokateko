+++
title = 'Replace Makefile with justfile'
status = 'done'
priority = 'medium'
tags = ['build', 'ci', 'devcontainer', 'refactor']
summary = 'Part 1 of the build and tooling refactor is done. A `justfile` replaces the `Makefile` with the same recipe names, and CI, Docker, the devcontainer and the docs use `just`.'
created_at = '2026-12-01T16:26:24Z'
changed_at = '2026-12-03T07:48:32Z'
+++

## Specification
Replace the `Makefile` with a `justfile` at the repository root. Part 1 of 3 of the refactor (part 2: multi-agent setup, part 3: drop Tailwind and daisyUI).

Decisions (maintainer, 2026-12-01):
- Delete the Makefile. Do not keep a shim.
- Do not track file times. Recipes always rebuild the web UI and run `bun install --frozen-lockfile`. Exception: `internal/version/licenses.json` is git-tracked, so a build generates it only if it is missing.
- Keep the recipe names of the old Make targets. Variables come from the environment (`INSTALL_DIR`, `VERSION`, `COMMIT`, `DATE`, `FUZZTIME`).

## Acceptance Criteria
- [x] `justfile` with groups build, test, setup, docker and private helpers; `just --fmt --check --unstable` passes
- [x] Makefile deleted; `make` removed from the devcontainer image; VS Code Makefile extension replaced with `nefrob.vscode-just-syntax`
- [x] CI, release and devcontainer workflows, root `Dockerfile` and `postCreateCommand` use `just`
- [x] AGENTS.md, README, CONTRIBUTING, CHANGELOG and code comments say `just`
- [x] `just lint test` passes
- [x] `just e2e-test` passes, also after the root `node_modules` link is removed
- [x] `VERSION=v0.0.0-test just test-install` passes (5 binaries, checksums, 6 installer checks)
- [x] `INSTALL_DIR` and `FUZZTIME` overrides work; `jokateko parse` passes; `just install` done

## Notes
- Verified: Go tests all ok, e2e 60/60, installer 6/6, fuzz-markdown 2s ok.
- **Found, not fixed:** when `licenses.json` is missing and `go run ./cmd/genlicenses` regenerates it, all Go packages are missing from `internal/version/licenses.json` and `web/src/data/licenses.json`. The Makefile ran the same command, so this is a genlicenses problem, not a justfile problem. Both files were restored from git.

## Completion Summary
- **Completed At:** 2026-12-03T07:48:32Z

### What Was Done
The `Makefile` is removed. The `justfile` (just 1.40+) has the same recipes in groups, with `env()` overrides for INSTALL_DIR, FUZZTIME and other variables. CI, Dockerfiles, the devcontainer, CONTRIBUTING and the CHANGELOG use `just`. The human reviewed and committed the change.

### Why / Rationale
`just` has clear recipe syntax, recipe groups, parameters and `just --list`, without Make's file-timestamp rules. Because `just` does not compare file times, recipes always rebuild the web UI, which the user accepted.
