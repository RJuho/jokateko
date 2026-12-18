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

# Start the embedded Web UI dev server (proxies /api to running jokateko serve)
[group('build')]
ui-dev: deps
    cd web && pnpm run dev

# Bundle the embedded Web UI into web/apps/embedded/dist/ using Node and esbuild
[group('build')]
ui-build: deps
    cd web && pnpm run build

# Start the hosted Vite PWA dev server (web/apps/pwa) on 0.0.0.0:5173
[group('build')]
pwa-dev: deps
    cd web && pnpm --filter @jokateko/pwa run dev --host 0.0.0.0 --port 5173

# Build the hosted Vite PWA into web/apps/pwa/dist/ (never embedded in Go)
[group('build')]
pwa-build: deps
    cd web && pnpm run build:pwa

# Build and preview the hosted Vite PWA on 0.0.0.0:4173 alongside a local blind signaling relay on 0.0.0.0:8090
[group('build')]
pwa-preview: build pwa-build
    #!/usr/bin/env bash
    set -euo pipefail
    ./{{ bin_dir }}/{{ binary }} signal -addr 0.0.0.0:8090 &
    SIGNAL_PID=$!
    trap 'kill "$SIGNAL_PID" 2>/dev/null || true' EXIT INT TERM
    cd web && pnpm --filter @jokateko/pwa run preview --host 0.0.0.0 --port 4173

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

# Generate type-safe queries using sqlc, TypeScript models, and open-source licenses (auto-installs sqlc if missing)
[group('build')]
generate: ensure-sqlc
    PATH="$(go env GOPATH)/bin:$PATH" sqlc generate -f internal/store/sqlc.yaml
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
    rm -rf test-results playwright-report web/test-results web/playwright-report screenshots

# ----------------------------------------------------------------------------
# Test
# ----------------------------------------------------------------------------

# Type-check the Web UI, including the drift check between the Valibot schemas and the generated Go types
[group('test')]
typecheck: deps
    cd web && pnpm run typecheck

# Run Web UI unit tests (Solid 2.0 node:test)
[group('test')]
ui-test: deps
    cd web && pnpm test

# Lint and format-check the Web UI with Biome
[group('test')]
ui-check: deps
    cd web && pnpm run check

# Auto-fix Web UI lint and format issues with Biome
[group('test')]
ui-check-fix: deps
    cd web && pnpm run check:fix

# Run all Web UI gates (typecheck, unit tests, Biome check, embedded bundle, hosted PWA build)
[group('test')]
ui-gate: typecheck ui-test ui-check ui-build pwa-build

# Run Go tests for specific packages without rebuilding Web UI (safe during parallel Go/Web work for packages not importing web)
[group('test')]
go-test +pkgs:
    CGO_ENABLED=0 go test -v {{ pkgs }}

# Type-check the Web UI, then run all Go tests with CGO disabled
[group('test')]
test: typecheck ui-build licenses
    CGO_ENABLED=0 go test -v ./...

# Run full repository checks (lint, Web UI gate, and all Go tests)
[group('test')]
check: lint ui-gate test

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

# Audit Go and Web dependencies for known security vulnerabilities (govulncheck + pnpm audit)
[group('test')]
audit: deps
    #!/usr/bin/env bash
    set -euo pipefail
    if command -v govulncheck >/dev/null 2>&1; then
        CGO_ENABLED=0 govulncheck ./...
    else
        CGO_ENABLED=0 go run golang.org/x/vuln/cmd/govulncheck@latest ./...
    fi
    cd web && pnpm audit

# Run Playwright end-to-end tests against a fresh build
[group('test')]
e2e-test: root-link build pwa-build playwright-browser
    {{ playwright }} test

# Capture README screenshots of a demo workspace and render the cover; output goes to screenshots/
[group('test')]
screenshots: root-link build playwright-browser
    {{ playwright }} test --config playwright.screenshots.config.ts

# Test site/install.sh end to end against freshly cross-compiled release assets
[group('test')]
test-install: cross-compile
    sh tests/install/run.sh

# Fuzz the Markdown and Decision parsers (FUZZTIME, default 10s per target)
[group('test')]
fuzz-markdown:
    CGO_ENABLED=0 go test -v ./internal/parser -fuzz=^FuzzParseTaskWithCriteria$ -fuzztime={{ fuzztime }}
    CGO_ENABLED=0 go test -v ./internal/parser -fuzz=^FuzzParseDecision$ -fuzztime={{ fuzztime }}

# Fuzz the read-only media engine (FUZZTIME, default 10s per target)
[group('test')]
fuzz-media:
    CGO_ENABLED=0 go test -v ./internal/media -fuzz=^FuzzValidateID$ -fuzztime={{ fuzztime }}
    CGO_ENABLED=0 go test -v ./internal/media -fuzz=^FuzzDetectMIME$ -fuzztime={{ fuzztime }}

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
fuzz-all: fuzz-markdown fuzz-media fuzz-api fuzz-mcp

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

# Optional: install the latest Claude Code CLI (pipes the vendor install script to bash) and set up its project harness files
[group('setup')]
install-claude:
    curl -fsSL https://claude.ai/install.sh | bash
    PATH="$HOME/.local/bin:$PATH" just skills agents mcp-sync claude-plugins

# Optional: install the latest Antigravity CLI, agy (pipes the vendor install script to bash), and set up its project harness files
[group('setup')]
install-antigravity:
    curl -fsSL https://antigravity.google/cli/install.sh | bash
    just skills agents mcp-sync

# ----------------------------------------------------------------------------
# AI agents: skills, plugins, agent files, hooks, MCP config
# ----------------------------------------------------------------------------

# Set up local AI harness files (skills, custom agents, MCP configs and Claude plugins)
[group('agents')]
ai-setup: skills agents mcp-sync claude-plugins

# Restore the shared agent skills from skills-lock.json and approved npm packages into .agents/skills/ and link them into .claude/skills/
[group('agents')]
skills: deps
    #!/usr/bin/env bash
    set -euo pipefail
    skills=$(jq -r '.skills | keys[] | if test("\\A[a-z][a-z0-9]*([.-][a-z0-9]+)*\\z") then . else error("invalid skill name: " + .) end' skills-lock.json)
    DISABLE_TELEMETRY=1 pnpm dlx --yes {{ skills_cli }} experimental_install
    mkdir -p .agents/skills .claude/skills
    keep="$skills"
    # Also expose pnpm-approved package-bundled skills (e.g. solid-2.0-cheatsheet from solid-js)
    if [ -d web/.agents/skills ]; then
        for pkg_skill in web/.agents/skills/*; do
            [ -L "$pkg_skill" ] || [ -d "$pkg_skill" ] || continue
            name=$(basename -- "$pkg_skill")
            [[ "$name" =~ ^[a-z][a-z0-9]*([.-][a-z0-9]+)*$ ]] || continue
            if ! printf '%s\n' "$skills" | grep -Fxq -- "$name"; then
                ln -sfn -- "../../$pkg_skill" ".agents/skills/$name"
                keep="${keep}"$'\n'"${name}"
            fi
        done
    fi
    while IFS= read -r s; do
        [ -n "$s" ] || continue
        [ -d ".agents/skills/$s" ] || { echo "missing restored skill directory: .agents/skills/$s" >&2; exit 1; }
        ln -sfn -- "../../.agents/skills/$s" ".claude/skills/$s"
    done <<< "$keep"
    for link in .agents/skills/* .claude/skills/*; do
        [ -L "$link" ] || continue
        name=$(basename -- "$link")
        if ! printf '%s\n' "$keep" | grep -Fxq -- "$name"; then
            rm -f -- "$link"
        fi
    done

# Maintainers: update all project skills to the latest commit and rewrite skills-lock.json (review the diff)
[group('agents')]
skills-update:
    DISABLE_TELEMETRY=1 pnpm dlx --yes {{ skills_cli }} update -p -y

# Maintainers: add one skill for Claude Code and Antigravity, e.g. `just skill-add trailofbits/skills sharp-edges`
[group('agents')]
skill-add repo skill:
    DISABLE_TELEMETRY=1 pnpm dlx --yes {{ skills_cli }} add {{ repo }} --skill {{ skill }} -a claude-code -a antigravity -y

# Install the Claude Code plugins declared in .claude/settings.json at project scope (run in a terminal or CI, not from a Claude session)
[group('agents')]
claude-plugins:
    #!/usr/bin/env bash
    set -euo pipefail
    if ! command -v claude >/dev/null; then echo "claude not found: skip the Claude Code plugins (see just install-claude)"; exit 0; fi
    plugins=$(jq -r '.enabledPlugins // {} | to_entries[] | select(.value == true) | .key | if test("\\A[a-zA-Z0-9][a-zA-Z0-9._-]*@[a-zA-Z0-9][a-zA-Z0-9._-]*\\z") then . else error("invalid plugin id: " + .) end' .claude/settings.json)
    claude plugin marketplace add anthropics/claude-plugins-official
    while IFS= read -r p; do
        [ -n "$p" ] || continue
        claude plugin install "$p" --scope project
    done <<< "$plugins"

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

# Maintainers: update skills, Claude Code plugins and the Antigravity CLI, then regenerate local harness files and show what changed
[group('agents')]
update-agents: skills-update claude-plugins-update antigravity-update agents mcp-sync
    git status --short skills-lock.json .agents .claude

# Generate the gitignored agent files for Claude Code (.claude/agents) and Antigravity (.agents/agents) from .agents/agent-src
[group('agents')]
agents:
    go run ./cmd/genagents

# Validate .agents/agent-src and check any existing generated agent files on disk
[group('agents')]
agents-check:
    go run ./cmd/genagents -check

# Generate the gitignored MCP configs for Claude Code (.mcp.json) and Antigravity (.agents/mcp_config.json) from .agents/mcp-src.json
[group('agents')]
mcp-sync:
    go run ./cmd/genmcp

# Validate .agents/mcp-src.json and check any existing generated MCP configs on disk
[group('agents')]
mcp-check:
    go run ./cmd/genmcp -check

# Test the git guard hook
[group('agents')]
test-hooks:
    bash .agents/hooks/git-guard_test.sh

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

# Ensure sqlc is installed (auto-installs into GOPATH/bin when missing)
[private]
ensure-sqlc:
    #!/usr/bin/env bash
    set -euo pipefail
    gopath_bin="$(go env GOPATH)/bin"
    export PATH="${gopath_bin}:${PATH}"
    if ! command -v sqlc >/dev/null 2>&1; then
        echo "sqlc not found; installing github.com/sqlc-dev/sqlc/cmd/sqlc@latest..."
        go install github.com/sqlc-dev/sqlc/cmd/sqlc@latest
    fi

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
