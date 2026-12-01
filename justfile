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

# Lockfile-pinned Playwright CLI (bunx could fetch a second copy that clashes with @playwright/test)

playwright := "web/node_modules/.bin/playwright"

# Pinned version of the agent-skills CLI (https://github.com/vercel-labs/skills)

skills_cli := "skills@1.7.0"
fuzztime := env("FUZZTIME", "10s")

# List all recipes
default:
    @just --list

# Run all tests, then build the binary
all: test build

# ----------------------------------------------------------------------------
# Build
# ----------------------------------------------------------------------------

# Bundle the Web UI into web/dist/ using Bun
[group('build')]
ui-build: deps
    cd web && bun run build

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
    cd web && bun run typecheck

# Type-check the Web UI, then run all Go tests with CGO disabled
[group('test')]
test: typecheck ui-build licenses
    CGO_ENABLED=0 go test -v ./...

# Run cmd/ and internal/ Go tests with a coverage profile (coverage.out) and print the total statement coverage
[group('test')]
cover: ui-build licenses
    CGO_ENABLED=0 go test -coverprofile=coverage.out ./cmd/... ./internal/...
    go tool cover -func=coverage.out | tail -1

# Check Go formatting and run go vet
[group('test')]
lint:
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

# Install development and code generation tools (sqlc)
[group('setup')]
install-tools:
    go install github.com/sqlc-dev/sqlc/cmd/sqlc@latest

# Restore the agent skills into .agents/skills/ (gitignored) from skills-lock.json; run once after cloning
[group('setup')]
skills:
    bunx {{ skills_cli }} experimental_install

# Maintainers only: update all agent skills to their latest versions and rewrite skills-lock.json
[group('setup')]
skills-update:
    bunx {{ skills_cli }} update -p -y

# Optional: install third-party AI agent CLIs (gopls MCP, Claude Code, Antigravity) by piping vendor install scripts to bash
[group('setup')]
install-ai-tools:
    go install golang.org/x/tools/gopls@latest
    mkdir -p "{{ install_dir }}"
    curl -fsSL https://antigravity.google/cli/install.sh | bash
    curl -fsSL https://claude.ai/install.sh | bash

# ----------------------------------------------------------------------------
# Docker
# ----------------------------------------------------------------------------

# Build the devcontainer image locally
[group('docker')]
devcontainer-build:
    docker build -t jokateko-devcontainer:latest -f .devcontainer/Dockerfile .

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
    cd web && bun install --frozen-lockfile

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
