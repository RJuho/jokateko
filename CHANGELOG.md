# Changelog

All notable changes to Jokateko are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- **Build:** a `justfile` replaces the `Makefile`. The recipe names are the same, so use `just build`, `just test` or `just install` in place of `make …`. Run `just` to list all recipes. Recipes always rebuild the web UI, because `just` does not compare file times.

### Added

- **AI agents:** six custom agents (`architect`, `go-coder`, `web-coder`, `go-tester`, `e2e-tester`, `security-reviewer`) for Claude Code and Antigravity. `cmd/genagents` generates the files for both tools from one source per agent in `.agents/agent-src/`. A git guard hook stops git writes in subagents. New shared skills (`modern-web-guidance`, Trail of Bits `differential-review`, `sharp-edges`, `property-based-testing`, `supply-chain-risk-auditor`), the Claude Code plugin `gopls-lsp`, and `just` recipes to install and update all agent tools. CI now runs `just lint`.
- **Online board:** each stable release publishes Jokateko's own board, exported by the release binary with `jokateko build`, at https://jokateko.dev/jokateko/.

## [0.1.0] - TBD

First public release.

### Added

- **Tasks-as-Code workspace:** tasks, milestones, strategies and glossary terms as Markdown files with TOML frontmatter in `.jokateko/`, with `jokateko init` scaffolding and a commented `config.toml` that overlays built-in defaults.
- **Live Web UI** (`jokateko serve`): Kanban board with drag and drop, filters, search and per-column sorting; month and week calendar of due dates and milestone timeframes; strategies and glossary views; Mermaid diagrams; light and dark theme. Changes on disk appear live over Server-Sent Events.
- **Task workflow:** acceptance-criteria checklists, notes, dependencies with cycle detection, created/changed/target timestamps, locked specs outside editable columns, and `complete_task` with a recorded completion summary.
- **Built-in MCP server** with tools for every entity, resources and a `next_task` prompt. `jokateko mcp` proxies to a running `serve` for the same folder or runs standalone, and fails over live in both directions.
- **Configurable board:** columns with owners and agent instructions, priorities, strategy tiers, tag vocabulary, UI translations and project locale.
- **Static export** (`jokateko build`): the whole board as one self-contained HTML file, with Mermaid from a pinned CDN (SRI), bundled, or off.
- **Validation** (`jokateko parse`): config, frontmatter, references and dependency cycles, with rule IDs and exit codes for CI.
- **One binary:** pure Go without CGO and with the web UI embedded, for Linux and macOS (amd64/arm64) and Windows (amd64), plus a `FROM scratch` Docker image. `about` and `licenses` list third-party licenses.
- **Install script:** `curl -fsSL https://jokateko.dev/install.sh | sh` installs the release binary on Linux and macOS after checking its SHA-256, without sudo.

### Security

- Binds to `127.0.0.1` by default; Cross-Origin protection, DNS-rebinding `Host` check, JSON-only API writes and a hash-based Content Security Policy. See [SECURITY.md](SECURITY.md).
- Raw HTML in Markdown bodies is shown as escaped text and script URLs in links are dropped. Static exports carry the same Content Security Policy as `serve`.

[Unreleased]: https://github.com/RJuho/jokateko/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/RJuho/jokateko/releases/tag/v0.1.0
