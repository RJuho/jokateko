+++
title = 'Plan devcontainer: add uv, evaluate Node instead of Bun'
status = 'done'
priority = 'low'
tags = ['devcontainer', 'refactor']
summary = 'Migrated the devcontainer to the official typescript-node:26-trixie image with uv, dropped Bun everywhere, moved the Web UI and tooling to Node v26 + pnpm + esbuild + @tailwindcss/cli + node:test, and blocked npm in web/.'
created_at = '2026-12-03T07:49:52Z'
changed_at = '2026-12-08T11:58:13Z'
+++

## Context
The devcontainer has no `uv`, Python or `npx`. Because of this:
- The scripts of the `supply-chain-risk-auditor` skill cannot run, so `security-reviewer` uses the skill only as a checklist.
- `modern-web-guidance` tells agents to use `npx`; the `web-coder` prompt replaces it with `bunx`.

Node has an official devcontainer image (`mcr.microsoft.com/devcontainers/javascript-node`) and features. Bun has no official devcontainer image, so the project builds its own image (`ghcr.io/rjuho/jokateko-devcontainer`).

Bun is part of the locked stack (AGENTS.md section 2: the Bun 1.4 bundler makes the single-file `web/dist/index.html`). A change from Bun to Node needs human approval. This task is a plan first; do not change the stack before the human decides.

## Plan scope
1. **uv:** add `uv` to the devcontainer (devcontainer feature or install recipe, latest version). Check that the `supply-chain-risk-auditor` scripts run. Remove the "uv/Python are missing" note from `security-reviewer` if they run.
2. **Node instead of Bun:** compare for each Bun use in the repo:
   - bundler (single self-contained HTML, inlined CSS and JS),
   - `bun test` unit tests,
   - package manager and lock file (`bun.lock`),
   - `bunx` in the justfile, the skills CLI and the agent prompts,
   - Playwright and Lighthouse runs,
   - CI, Dockerfiles and the devcontainer image.
   For each one, give the Node replacement, the new dependencies (a bundler such as esbuild or Vite, a test runner), and the effect on build time and on the supply chain.
3. Option: keep Bun, but base the devcontainer on the official Node image and add Bun as a feature. Compare this with a full change.
4. Write the result and a recommendation into this task, and ask the human for a decision.

## Acceptance criteria
- [x] Plan for `uv` in the devcontainer, with the install method and the version policy (always latest).
- [x] List of all Bun uses in the repo, with the Node replacement for each.
- [x] New dependencies and supply-chain effect of a change to Node are listed.
- [x] Options compared: (a) keep Bun, (b) official Node image + Bun, (c) full change to Node.
- [x] Recommendation in the task, and the human has decided.
- [x] Follow-up implementation tasks created for the decision.

## Notes

### [2026-12-08 10:51 UTC]

Decision confirmed by user (working directly on `main` in two phases; full plan saved in `dump/261203-devcontainer-node-pnpm-migration-plan.md`):
- Move from custom `oven/bun` image to standard `mcr.microsoft.com/devcontainers/typescript-node:26-trixie` with official Dev Container Features: `go:1` (1.27), `python:1` (`installTools: true`, `toolsToInstall: "uv"`), `docker-outside-of-docker:1` (`moby: false` for Debian Trixie & macOS ARM64), and `github-cli:1`.
- Keep extra `apt` CLI tools, `pnpm` (`npm install -g pnpm`), and shared Playwright Chromium (`/ms-playwright`) baked in `.devcontainer/Dockerfile` so published devcontainer images work directly in CI, Release, and root `Dockerfile`.
- Full Bun → Node v26 + pnpm migration: Phase 1 migrates devcontainer + workflows + root `Dockerfile` (with a temporary `oven/bun` binary copy bridge), followed by container rebuild; Phase 2 removes Bun completely and migrates `web/` to Node v26 + `pnpm` + `esbuild` + `@tailwindcss/cli` + `node:test`.

### [2026-12-08 10:59 UTC]

Phase 1 edits complete on `main` (ready for local Dev Container rebuild before Phase 2):
- `.devcontainer/Dockerfile`: switched to `ARG VARIANT=26-trixie` + `mcr.microsoft.com/devcontainers/typescript-node:${VARIANT}` (no Bun), pinned `pnpm@12.26.0` (`--ignore-scripts`), Trixie CLI tools (`unzip`, `tree`, `ripgrep`, `fd-find`, `jq`, `bat`, `just`), shared Playwright Chromium (`playwright@1.65.2` in `/ms-playwright`), `USER node`.
- `.devcontainer/devcontainer.json`: `build.args.VARIANT = "26-trixie"`, features `go:1` (`1.27`, `installGoTools: false`), `python:1` (`latest`, `installTools: true`, `toolsToInstall: "uv"`), `docker-outside-of-docker:1` (`moby: false`), `github-cli:1`, `remoteUser: "node"`, removed `oven.bun-vscode`.
- `Dockerfile`: `bun` -> `node`.
- `.github/workflows/devcontainer.yml`: added `set -euo pipefail` and toolchain + `uv run collect.py --help` checks.
- `.github/workflows/release.yml`: switched `devcontainer` job to `devcontainers/ci` (multi-arch with features baked in), validated `VERSION` regex, moved digest resolution to downstream `docker` job after `devcontainers/ci` post-step push.
- `.github/dependabot.yml`: added `package-ecosystem: devcontainers` (`directory: /`).
- `justfile`: updated `devcontainer-build` (`@devcontainers/cli@0.92.0`) and `skills` recipes (`npx --yes` with `npm_config_ignore_scripts=true`).
- Security review findings B1, B2, B3, M1, M2, M4, m1 all resolved; `just lint` passed. Next: rebuild devcontainer locally and execute Phase 2 (`dump/261203-devcontainer-node-pnpm-migration-plan.md`).

### [2026-12-08 11:54 UTC]

Phase 2 complete: dropped Bun everywhere, migrated to Node v26 + pnpm + esbuild + `@tailwindcss/cli` + `node:test`, and enforced pnpm (blocking `npm`).

Summary of Phase 2 changes:
- `web/`: removed `bun-plugin-tailwind`, `@types/bun`, `web/bun.lock`, `web/bunfig.toml`; added `esbuild` and `@tailwindcss/cli` (`devDependencies`), `web/pnpm-lock.yaml`, `web/pnpm-workspace.yaml` (denying build scripts and overriding `postcss-selector-parser >=6.1.5` for GHSA-rj75-hqrm-r3gf), `web/.npmrc` (`engine-strict=true`), `web/scripts/assert-pnpm.mjs`, `web/scripts/ts-resolve.mjs`; added `packageManager`, `devEngines`, and `engines.npm = "please-use-pnpm"` in `web/package.json` so `npm install`, `npm run`, and `npm test` fail immediately.
- Rewrote `web/scripts/bundle.ts` (esbuild + `@tailwindcss/cli` + `</style`/`</script` guards), `web/scripts/dev.ts` (`node:http` + esbuild + safe URL/stream handling), and `web/scripts/check-tailwind.ts`; migrated all 14 `web/src/**/*.test.ts` files from `bun:test` to `node:test` + `node:assert/strict` (92/92 passing).
- Updated `cmd/genlicenses/` (removed `bun-plugin-tailwind` exclusion) and regenerated `internal/version/licenses.json` and `web/src/data/licenses.json`.
- Updated `tests/e2e/about-licenses.spec.ts` and `tests/lighthouse/helpers/audit.ts`.
- Replaced `bun`/`npx`/`bunx` with `pnpm` / `pnpm dlx` across `justfile`, `.mcp.json` (+ `.agents/mcp_config.json`), `.devcontainer/Dockerfile`, `.github/dependabot.yml` (`package-ecosystem: npm`), `.github/workflows/devcontainer.yml` (also triggers on `.devcontainer/devcontainer-lock.json` and verifies `! command -v bun`, `! npm install`, `pnpm audit`), `.github/workflows/release.yml`, `tsconfig.json`, `.gitignore` (`.pnpm-store/`, `pnpm-debug.log*`), `.dockerignore`, docs (`AGENTS.md`, `CONTRIBUTING.md`, `README.md`, `SECURITY.md`), agent sources (`.agents/agent-src/` + regenerated via `just agents`), and strategies (`architecture`, `project-structure`, `web-ui-architecture`, `agent-team`).

Verified:
- `cd web && pnpm install --frozen-lockfile && pnpm test && pnpm run check && pnpm audit` (exit 0; 92/92 unit tests; 0 advisories)
- `npm install --dry-run`, `npm install --ignore-scripts --dry-run`, `npm run build`, `npm test`, `npm run typecheck` all fail immediately in `web/` (`EBADDEVENGINES`) with no `package-lock.json` created
- `just lint typecheck test e2e-test install` (all pass; 60/60 Playwright E2E tests pass)
- `./bin/jokateko parse` (healthy)
- `go run golang.org/x/vuln/cmd/govulncheck@latest ./...` (0 vulnerabilities)
- `uv run .agents/skills/supply-chain-risk-auditor/scripts/collect.py` + `render.py` ran cleanly in devcontainer.

## Completion Summary
- **Completed At:** 2026-12-08T11:58:13Z

### What Was Done
- Replaced the custom oven/bun devcontainer with mcr.microsoft.com/devcontainers/typescript-node:26-trixie, official features (go:1, docker-outside-of-docker:1, github-cli:1, pinned in .devcontainer/devcontainer-lock.json), pinned pnpm and Playwright Chromium, and uv/uvx from ghcr.io/astral-sh/uv:latest.
- Updated Dockerfile, .github/workflows/devcontainer.yml, .github/workflows/release.yml (multi-arch devcontainers/ci with digest-pinned scratch image build), and .github/dependabot.yml (added devcontainers and switched web/ from bun to npm ecosystem).
- Migrated web/ from Bun to Node v26 + pnpm + esbuild + @tailwindcss/cli + node:test: replaced web/bun.lock and web/bunfig.toml with web/pnpm-lock.yaml and web/pnpm-workspace.yaml (denying build scripts and overriding postcss-selector-parser >=6.1.5), rewrote bundle.ts, dev.ts, and check-tailwind.ts, added ts-resolve.mjs, and migrated all 14 unit test suites to node:test.
- Blocked npm in web/ via packageManager, devEngines, engines.npm, web/.npmrc (engine-strict=true), and web/scripts/assert-pnpm.mjs.
- Replaced bun/bunx/npx with pnpm/pnpm dlx across justfile, .mcp.json, .agents/mcp_config.json, agent definitions, docs, and strategies; updated cmd/genlicenses, regenerated licenses.json, updated E2E/Lighthouse tests, and added .pnpm-store/ to .gitignore and .dockerignore.

### Why / Rationale
Moving to the official typescript-node devcontainer with uv enables Python-based agent skills (such as supply-chain-risk-auditor) and uses standard upstream tooling. Replacing Bun with Node v26, pnpm, esbuild, and node:test removes the custom runtime dependency, enables Dependabot security alerts for web/ dependencies, and enforces pnpm strictly so npm cannot create conflicting lockfiles or installs.
