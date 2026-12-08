# Contributing

Thanks for helping! Jokateko is developed with Jokateko: the plan, the architecture rules and the vocabulary live in [`.jokateko/`](.jokateko/). Read the tier-1 [architecture](.jokateko/strategies/architecture.md) and [dependency](.jokateko/strategies/pure-go-dependencies.md) strategies before your first change.

## Setup

**Devcontainer (recommended).** Open the repository in VS Code (or any devcontainer tool) and choose *Reopen in Container*. The image (`ghcr.io/rjuho/jokateko-devcontainer`) includes Go, Node 26, pnpm, uv, and Playwright Chromium, and runs `just ai-setup` on creation.

**Manual.** You need Go 1.27+, [Node.js](https://nodejs.org) 26+, [pnpm](https://pnpm.io) 12+, and [just](https://just.systems) 1.40+. `just install-tools` installs `sqlc` (only `just generate` needs it) and `gopls`. Run `just ai-setup` once to restore the AI agent skills listed in `skills-lock.json`, generate the custom agent and MCP configs, and install the Claude Code plugins.

## Recipes

The `justfile` holds all build, test and setup recipes. Run `just` to list them. Set variables through the environment, for example `INSTALL_DIR=/usr/local/bin just install` or `FUZZTIME=1m just fuzz-all`.

| Recipe | Does |
|---|---|
| `build` · `install` | Build `bin/jokateko` (always rebuilds the web UI first); copy it to `INSTALL_DIR` (default `~/.local/bin`) |
| `test` · `cover` | Go tests with `CGO_ENABLED=0`; `cover` also writes `coverage.out` and prints total coverage |
| `lint` | `gofmt` check, `go vet`, and the agent checks (`agents-check`, `mcp-check`, `test-hooks`) |
| `e2e-test` · `lighthouse-test` | Playwright end-to-end tests; Lighthouse audits of every view (reports in `lighthouse-report/`) |
| `test-install` | Cross-compiles the release binaries and runs `site/install.sh` against them (checksum, install, failure cases) |
| `screenshots` | README screenshots of a demo workspace and the cover image built from them (output in `screenshots/`; copy `cover.jpg` and `cover-social.jpg` to `.github/assets/cover.jpg` and `social-preview.jpg` to update them) |
| `generate` | Regenerate sqlc queries, TypeScript types and license data |
| `fuzz-markdown` · `fuzz-api` · `fuzz-mcp` · `fuzz-all` | Go fuzzing (`FUZZTIME=10s` by default) |
| `chaos-test` | Concurrent REST + MCP + file-edit stress test |
| `cross-compile` · `docker-build` | Release binaries for all platforms with `checksums.txt`; the `FROM scratch` image |
| `ai-setup` · `skills` · `skills-update` · `skill-add` | Set up local AI harness files (skills, agents, MCP configs, Claude plugins); restore or update shared skills (`skills-lock.json`) or add one |
| `claude-plugins` · `claude-plugins-update` · `update-agents` | Install the Claude Code plugins from `.claude/settings.json`; update them; update skills, plugins and the Antigravity CLI and regenerate harness files |
| `agents` · `agents-check` · `mcp-sync` · `mcp-check` | Generate the gitignored agent files from `.agents/agent-src/` and MCP configs from `.agents/mcp-src.json`; validate both |
| `install-claude` · `install-antigravity` | Optional: install the latest Claude Code or Antigravity CLI and set up its project harness files |
| `clean` · `clean-cache` | Remove `bin/`; clear Go caches and test reports |

## Workflow

1. **Every change has a Jokateko task.** Create one in Backlog (UI or MCP) with a summary and `- [ ]` acceptance criteria, and include the task file in your pull request.
2. **Change `.jokateko/` only through the Web UI or the MCP tools**, never by editing the files. Agents get this rule automatically; see [AGENTS.md](AGENTS.md).
3. **Read the relevant strategies first**, and update them in the same PR when behaviour changes.
4. **No new dependencies** in `go.mod` or `web/package.json` without maintainer approval. Go code must build with `CGO_ENABLED=0`.
5. Move the task to **In Review** when you're done. A maintainer reviews it and completes it.

## Tests

- **Go:** standard `testing`, next to the code as `*_test.go`.
- **Web UI:** `node:test` unit tests (`cd web && pnpm test`) next to the code, Playwright specs in `tests/e2e/`. Target elements only through `data-testid`.
- **Before a PR:** `just lint test e2e-test` and `jokateko parse` must pass.
- **Race detector:** `go test -race` needs CGO and a C compiler, which the devcontainer doesn't have. Run it on a host that does when you touch concurrency.

## AI-assisted contributions

Welcome, and held to the same review bar as any other change. The agent works through the Jokateko MCP tools and leaves the task In Review. A human reviews the result, makes the commit, and is responsible for it.

The project has six custom agents for Claude Code and Antigravity: `architect`, `go-coder`, `web-coder`, `go-tester`, `e2e-tester` and `security-reviewer`. Change an agent in `.agents/agent-src/<name>.md` and run `just agents`; change MCP servers in `.agents/mcp-src.json` and run `just mcp-sync`. All generated outputs (`.claude/agents/`, `.agents/agents/`, `.mcp.json`, `.agents/mcp_config.json`, `.agents/skills/`, `.claude/skills/`) are gitignored and recreated by `just ai-setup` (or `just install-claude` / `just install-antigravity`). The rules for the main agent are in `AGENTS.md`, and the design is in the strategy `agent-team`. A skill or plugin must come from the vendor of the technology, Anthropic, Google, Microsoft, JetBrains or Trail of Bits; add skills with `just skill-add`.

## Commits and pull requests

- One task per pull request. The PR description names the task ID (for example `261005-fix-login-redirect`).
- Commit subject: `Complete task: <task title>`, or a short imperative sentence for smaller changes.

## Releases (maintainers)

1. Make sure `main` is green and every task in the release milestone is done.
2. In [CHANGELOG.md](CHANGELOG.md), move the `[Unreleased]` entries under a new `## [X.Y.Z] - YYYY-MM-DD` heading, update the compare links at the bottom, and commit.
3. Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`.
4. The release workflow cross-compiles the binaries, publishes them with `checksums.txt`, and pushes the Docker images to `ghcr.io/rjuho`. A tag with a suffix (`v0.1.0-rc1`) becomes a GitHub pre-release and doesn't move the `latest` image tag.

The release page links to the CHANGELOG for the curated highlights, followed by GitHub's generated list of merged pull requests and contributors. Pre-releases don't need their own CHANGELOG section.
