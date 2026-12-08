# Jokateko task runner. Run `just` to list all recipes.
#
# Override a variable with an environment variable, for example:
#   INSTALL_DIR=/usr/local/bin just install
#   VERSION=v1.2.3 just cross-compile
#   FUZZTIME=1m just fuzz-all

set shell := ["bash", "-euo", "pipefail", "-c"]
set windows-shell := ["bash", "-euo", "pipefail", "-c"]

# Binary name, output directory and install location

binary := "jokateko"
bin_dir := "bin"
install_dir := env("INSTALL_DIR", home_directory() / ".local/bin")

# Release targets for cross-compilation (GOOS/GOARCH)

platforms := "linux/amd64 linux/arm64 darwin/amd64 darwin/arm64 windows/amd64"

# Version injection variables for link time

version := env("VERSION", `git describe --tags --always --dirty 2>/dev/null || echo dev`)
commit := env("COMMIT", `git rev-parse --short HEAD 2>/dev/null || echo none`)
date := env("DATE", `date -u +%Y-%m-%dT%H:%M:%SZ`)

# CSP script/style hashes are derived at runtime from the embedded index.html,
# so they are intentionally not injected here (single source of truth).

version_pkg := "github.com/RJuho/jokateko/internal/version"
ldflags := "-X '" + version_pkg + ".Version=" + version + "' -X '" + version_pkg + ".Commit=" + commit + "' -X '" + version_pkg + ".Date=" + date + "' -s -w"
go_build := "CGO_ENABLED=0 go build -trimpath -ldflags=\"" + ldflags + "\""

# Generated, git-tracked license report; generated only if missing (use `just generate` to refresh)

licenses_json := "internal/version/licenses.json"

# Lockfile-pinned Playwright CLI (pnpm dlx could fetch a second copy that clashes with @playwright/test)

playwright := "web/node_modules/.bin/playwright"

# Agent-skills CLI (https://github.com/vercel-labs/skills); always the latest release (always-latest policy)

skills_cli := "skills@latest"

# Claude Code plugins installed at project scope by `just claude-plugins`

claude_plugins := "gopls-lsp@claude-plugins-official"
fuzztime := env("FUZZTIME", "10s")

# List all recipes
default:
    @just --list

# Show the available recipes and descriptions
help: default

# Run all tests, then build the binary
all: test build

# ----------------------------------------------------------------------------
# Build
# ----------------------------------------------------------------------------

# Bundle the Web UI into web/dist/ using Node and esbuild
[group('build')]
ui-build: deps
    cd web && pnpm run build

# Build the Go binary with link-time version flags (honours GOOS/GOARCH from the environment)
[group('build')]
build: ui-build licenses
    mkdir -p {{ bin_dir }}
    {{ go_build }} -o {{ bin_dir }}/{{ binary }} ./cmd/jokateko

# Build and install the binary into INSTALL_DIR (default ~/.local/bin)
[group('build')]
install: build
    mkdir -p "{{ install_dir }}"
    install -m 0755 {{ bin_dir }}/{{ binary }} "{{ install_dir }}/{{ binary }}"

# Cross-compile static zero-CGO binaries for Linux, macOS and Windows, with checksums
[group('build')]
cross-compile: ui-build licenses
    #!/usr/bin/env bash
    set -euo pipefail
    mkdir -p {{ bin_dir }}
    for p in {{ platforms }}; do
        os=${p%/*}; arch=${p#*/}; ext=; [ "$os" = windows ] && ext=.exe
        echo "building $os/$arch"
        GOOS=$os GOARCH=$arch {{ go_build }} -o {{ bin_dir }}/{{ binary }}-$os-$arch$ext ./cmd/jokateko
    done
    cd {{ bin_dir }} && sha256sum {{ binary }}-* > checksums.txt

# Generate type-safe queries using sqlc, TypeScript models, and open-source licenses
[group('build')]
generate:
    sqlc generate -f internal/store/sqlc.yaml
    go run ./cmd/gentypes
    go run ./cmd/genlicenses

# Remove built artifacts
[group('build')]
clean:
    rm -rf {{ bin_dir }}

# Reclaim disk space: Go build/test/fuzz caches and Playwright outputs
[group('build')]
clean-cache:
    go clean -cache -testcache -fuzzcache
    rm -rf test-results playwright-report web/test-results web/playwright-report lighthouse-report screenshots

# ----------------------------------------------------------------------------
# Test
# ----------------------------------------------------------------------------

# Type-check the Web UI, including the drift check between the Valibot schemas and the generated Go types
[group('test')]
typecheck: deps
    cd web && pnpm run typecheck

# Type-check the Web UI, then run all Go tests with CGO disabled
[group('test')]
test: typecheck ui-build licenses
    CGO_ENABLED=0 go test -v ./...

# Run cmd/ and internal/ Go tests with a coverage profile (coverage.out) and print the total statement coverage
[group('test')]
cover: ui-build licenses
    CGO_ENABLED=0 go test -coverprofile=coverage.out ./cmd/... ./internal/...
    go tool cover -func=coverage.out | tail -1

# Check Go formatting, go vet, the agent files, the MCP config and the hooks
[group('test')]
lint: agents-check mcp-check test-hooks
    @test -z "$(gofmt -l cmd internal web tests)" || { echo "gofmt needed:"; gofmt -l cmd internal web tests; exit 1; }
    CGO_ENABLED=0 go vet ./...

# Run Playwright end-to-end tests against a fresh build
[group('test')]
e2e-test: root-link build playwright-browser
    {{ playwright }} test

# Run Lighthouse audits of every Web UI view over Playwright Chromium (CDP); reports go to lighthouse-report/
[group('test')]
lighthouse-test: root-link build playwright-browser
    {{ playwright }} test --config playwright.lighthouse.config.ts

# Capture README screenshots of a demo workspace and render the cover; output goes to screenshots/
[group('test')]
screenshots: root-link build playwright-browser
    {{ playwright }} test --config playwright.screenshots.config.ts

# Test site/install.sh end to end against freshly cross-compiled release assets
[group('test')]
test-install: cross-compile
    sh tests/install/run.sh

# Fuzz the Markdown parser (FUZZTIME, default 10s)
[group('test')]
fuzz-markdown:
    CGO_ENABLED=0 go test -v ./internal/parser -fuzz=Fuzz -fuzztime={{ fuzztime }}

# Fuzz the REST API (FUZZTIME, default 10s)
[group('test')]
fuzz-api:
    CGO_ENABLED=0 go test -v ./internal/server -fuzz=Fuzz -fuzztime={{ fuzztime }}

# Fuzz the MCP endpoint (FUZZTIME, default 10s)
[group('test')]
fuzz-mcp:
    CGO_ENABLED=0 go test -v ./internal/mcp -fuzz=Fuzz -fuzztime={{ fuzztime }}

# Run all fuzz tests
[group('test')]
fuzz-all: fuzz-markdown fuzz-api fuzz-mcp

# Run the multichannel integration chaos test (about 10s)
[group('test')]
chaos-test:
    CGO_ENABLED=0 go test -v ./tests/chaos -count=1

# ----------------------------------------------------------------------------
# Setup
# ----------------------------------------------------------------------------

# Install development and code generation tools (sqlc, gopls for the Go MCP server and the gopls-lsp plugin)
[group('setup')]
install-tools:
    go install github.com/sqlc-dev/sqlc/cmd/sqlc@latest
    go install golang.org/x/tools/gopls@latest

# Optional: install the latest Claude Code CLI (pipes the vendor install script to bash)
[group('setup')]
install-claude:
    curl -fsSL https://claude.ai/install.sh | bash

# Optional: install the latest Antigravity CLI, agy (pipes the vendor install script to bash)
[group('setup')]
install-antigravity:
    curl -fsSL https://antigravity.google/cli/install.sh | bash

# ----------------------------------------------------------------------------
# AI agents: skills, plugins, agent files, hooks, MCP config
# ----------------------------------------------------------------------------

# Restore the shared agent skills (Claude Code and Antigravity) from skills-lock.json into .agents/skills/
[group('agents')]
skills:
    DISABLE_TELEMETRY=1 pnpm dlx --yes {{ skills_cli }} experimental_install

# Maintainers: update all project skills to the latest commit and rewrite skills-lock.json (review the diff)
[group('agents')]
skills-update:
    DISABLE_TELEMETRY=1 pnpm dlx --yes {{ skills_cli }} update -p -y

# Maintainers: add one skill for Claude Code and Antigravity, e.g. `just skill-add trailofbits/skills sharp-edges`
[group('agents')]
skill-add repo skill:
    DISABLE_TELEMETRY=1 pnpm dlx --yes {{ skills_cli }} add {{ repo }} --skill {{ skill }} -a claude-code -a antigravity -y

# Install the Claude Code plugins at project scope (run in a terminal or CI, not from a Claude session)
[group('agents')]
claude-plugins:
    #!/usr/bin/env bash
    set -euo pipefail
    if ! command -v claude >/dev/null; then echo "claude not found: skip the Claude Code plugins (see just install-claude)"; exit 0; fi
    claude plugin marketplace add anthropics/claude-plugins-official
    for p in {{ claude_plugins }}; do claude plugin install "$p" --scope project; done

# Update the Claude Code plugins of this project to the latest version
[group('agents')]
claude-plugins-update:
    #!/usr/bin/env bash
    set -euo pipefail
    claude plugin marketplace update
    claude plugin list --json \
      | jq -r '.[] | select(.scope == "project") | .id | select(test("@(skills-dir|builtin)$") | not)' \
      | while read -r p; do claude plugin update "$p" --scope project -y; done

# Update the Antigravity CLI (agy has no plugin update command; shared skills come from `just skills-update`)
[group('agents')]
antigravity-update:
    agy update

# Maintainers: update skills, Claude Code plugins and the Antigravity CLI, then show what changed
[group('agents')]
update-agents: skills-update claude-plugins-update antigravity-update
    git status --short skills-lock.json .agents .claude

# Generate the agent files for Claude Code (.claude/agents) and Antigravity (.agents/agents) from .agents/agent-src
[group('agents')]
agents:
    go run ./cmd/genagents

# Check that the generated agent files are up to date and valid
[group('agents')]
agents-check:
    go run ./cmd/genagents -check

# Generate the Antigravity MCP config (.agents/mcp_config.json) from the Claude Code config (.mcp.json)
[group('agents')]
mcp-sync:
    just _mcp-render > .agents/mcp_config.json.tmp
    mv .agents/mcp_config.json.tmp .agents/mcp_config.json

# Check that .agents/mcp_config.json matches .mcp.json
[group('agents')]
mcp-check:
    @diff <(just _mcp-render) <(jq -S . .agents/mcp_config.json) > /dev/null || { echo ".agents/mcp_config.json is out of date (run just mcp-sync)"; exit 1; }
    @echo "MCP config in sync"

# Test the git guard hook
[group('agents')]
test-hooks:
    bash .agents/hooks/git-guard_test.sh

# Map .mcp.json to the Antigravity format: no type, url -> serverUrl; stop on ${VAR} (Antigravity does not expand it) and on sse/ws
[private]
_mcp-render:
    @if grep -q '\${' .mcp.json; then echo '.mcp.json uses ${VAR}; Antigravity does not expand it' >&2; exit 1; fi
    @jq -S '{mcpServers: (.mcpServers | with_entries(.value |= ( \
      if (.type // "stdio") == "stdio" then del(.type) \
      elif (.type == "http" or .type == "streamable-http") then (.serverUrl = .url | del(.url, .type, .headersHelper)) \
      else error("unsupported transport for Antigravity: " + .type) end)))}' .mcp.json

# ----------------------------------------------------------------------------
# Docker
# ----------------------------------------------------------------------------

# Build the devcontainer image locally (including devcontainer features)
[group('docker')]
devcontainer-build:
    pnpm dlx --yes @devcontainers/cli@0.92.0 build --workspace-folder . --image-name jokateko-devcontainer:latest

# Build the minimal production scratch image, using the local devcontainer image as builder
[group('docker')]
docker-build:
    docker build --build-arg DEVCONTAINER_IMAGE=jokateko-devcontainer:latest -t {{ binary }}:latest .

# ----------------------------------------------------------------------------
# Helpers
# ----------------------------------------------------------------------------

# Install Web UI dependencies from the lockfile
[private]
deps:
    cd web && pnpm install --frozen-lockfile

# Root link, so the repo-root Playwright configs and tests resolve @playwright/test from web/
[private]
root-link: deps
    ln -sfn web/node_modules node_modules

# Generate the license report only if it is missing (it is git-tracked)
[private]
licenses:
    [ -f {{ licenses_json }} ] || go run ./cmd/genlicenses

# Install the Chromium that matches the pinned Playwright version (no-op if present)
[private]
playwright-browser: deps
    {{ playwright }} install chromium
