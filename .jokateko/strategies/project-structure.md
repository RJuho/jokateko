+++
title = 'Project Structure'
tier = 2
tags = ['backend', 'docs', 'frontend']
summary = 'Map of the Go backend, the web/ pnpm workspace (@jokateko/ui, @jokateko/embedded, @jokateko/pwa), generated artifacts, Playwright tests, and repository rules.'
+++

# Project Structure

Jokateko ships as **one pure-Go binary** (CLI, daemon, MCP server) that embeds a **Solid.js 2.0 UI** with native CSS compiled with `@solidjs/compiler` and built with Node, pnpm, and `esbuild`. The `web/` directory is a pnpm workspace so the shared Solid.js 2.0 UI (`@jokateko/ui`) serves both the embedded daemon bundle (`@jokateko/embedded`) and the hosted GitHub Pages PWA (`@jokateko/pwa` at `jokateko.dev/`). The repository's `.jokateko/` folder dogfoods the tool itself and holds all project documentation as strategies and glossary terms. Package-level detail: *Go packages and data flow* and *Web UI architecture*. The user-facing `.jokateko/` layout: *Workspace and entity file format*.

## Directory map

```mermaid
flowchart TB
    root(["jokateko/ · one pure-Go binary embedding the Solid.js 2.0 UI"])

    subgraph GO ["Go backend"]
        direction TB
        cmdJ["cmd/jokateko/<br/>CLI: serve · mcp · build · parse · init · version · about · licenses"]
        cmdGen["cmd/gentypes · cmd/genlicenses · cmd/genagents · cmd/genmcp<br/>code and harness generators"]
        core["internal/ model · parser · validator<br/>domain types, Markdown + TOML, DAG checks"]
        data["internal/ store · watcher · writer<br/>in-memory SQLite (sqlc), fsnotify, atomic writes"]
        api["internal/ service · server · mcp · proxy<br/>shared mutations, REST + SSE + APIHandler, MCP tools, stdio proxy"]
        misc["internal/ config · csp · exporter · version<br/>TOML config, Content-Security-Policy, static export, licenses"]
    end

    subgraph WEB ["web/ · pnpm workspace (Solid.js 2.0)"]
        direction TB
        pkgUI["packages/ui (@jokateko/ui)<br/>ui · primitives · components · styles · state · transport · schemas · utils · types"]
        appEmb["apps/embedded (@jokateko/embedded)<br/>index.html · src/main.tsx · scripts/bundle.ts & dev.ts · dist/ (generated)"]
        appPwa["apps/pwa (@jokateko/pwa)<br/>standalone hosted PWA for jokateko.dev/ (never embedded in Go)"]
        scripts["scripts/<br/>solid-plugin.ts · ts-resolve.mjs · assert-pnpm.mjs"]
        embed["embed.go<br/>go:embed apps/embedded/dist"]
    end

    subgraph QA ["Tests"]
        direction TB
        e2e["tests/e2e/ · Playwright + @axe-core/playwright"]
        chaos["tests/chaos/ · Go chaos test"]
    end

    subgraph META ["Project & infra"]
        direction TB
        jk[".jokateko/<br/>tasks · milestones · strategies · glossary"]
        infra[".github/workflows · .devcontainer · Dockerfile · site/"]
    end

    root --> GO
    root --> WEB
    root --> QA
    root --> META
    pkgUI --> appEmb
    pkgUI --> appPwa
    scripts -. builds .-> appEmb
    appEmb -. embedded .-> embed
```

## Generated artifacts and their sources

Never edit the right-hand side by hand. Change the source and regenerate.

```mermaid
flowchart LR
    pkg["web/package.json + packages/*/package.json + pnpm-lock.yaml"] -->|pnpm run build| dist["web/apps/embedded/dist/*<br/>index.html.gz, mermaid.min.js.gz,<br/>mermaid.json (version + SRI), hashes.json"]
    srcUI["web/packages/ui/src/** + web/apps/embedded/src/**"] -->|pnpm run build| dist
    dist -->|go:embed| bin["bin/jokateko"]

    models["internal/model/*.go"] -->|go run ./cmd/gentypes| ts["web/packages/ui/src/types/generated.ts"]
    ts -->|pnpm run typecheck| drift["web/packages/ui/src/types/drift.ts<br/>must match schemas/models.ts"]
    sql["internal/store/schema.sql<br/>queries.sql + sqlc.yaml"] -->|sqlc generate| sqlgo["internal/store/queries.sql.go<br/>models.go · querier.go"]
    gomod["go.mod (direct requires)"] -->|go run ./cmd/genlicenses| lic["internal/version/licenses.json<br/>web/packages/ui/src/data/licenses.json"]
    pkg -->|go run ./cmd/genlicenses| lic

    agentSrc[".agents/agent-src/*.md"] -->|just agents| agentOut[".claude/agents/* · .agents/agents/*<br/>(gitignored)"]
    mcpSrc[".agents/mcp-src.json"] -->|just mcp-sync| mcpOut[".mcp.json · .agents/mcp_config.json<br/>(gitignored)"]
    skillsLock["skills-lock.json + pnpm skills"] -->|just skills| skillsOut[".agents/skills/* · .claude/skills/*<br/>(gitignored)"]

    jkdir[".jokateko/**"] -->|jokateko build| export["dist-kanban/index.html<br/>static export (gitignored)"]
```

`just generate` runs sqlc, gentypes and genlicenses. `just ai-setup` runs skills, agents, mcp-sync and claude-plugins. `just test` first runs `just typecheck` (`tsc --noEmit` across the `web/` workspace), so a Go model change that the hand-written Valibot schemas don't follow fails the build (see *Web UI architecture*). `just build` rebuilds `web/apps/embedded/dist`, then compiles the binary. Because `web/apps/embedded/dist` is generated and gitignored, `go install …@latest` cannot build Jokateko. Use `just build`.

## Key configuration files

| File | Purpose |
|---|---|
| `go.mod` / `go.sum` | Go module and locked dependencies (no CGO, see *Pure Go Zero-CGO & Minimal Dependencies*) |
| `web/package.json` / `web/pnpm-lock.yaml` / `web/pnpm-workspace.yaml` / `web/.npmrc` | Workspace root dependencies, package discovery (`packages/*`, `apps/*`), pnpm skill/build permissions, and strict pnpm enforcement. The lockfile pins exact versions and integrity hashes, including Mermaid's CDN version and SRI |
| `web/packages/ui/package.json` / `web/apps/embedded/package.json` | Shared UI package (`@jokateko/ui`) and embedded single-file app (`@jokateko/embedded`) manifests |
| `justfile` | Single entry point: `build`, `install`, `typecheck`, `test`, `cover`, `e2e-test`, `screenshots`, `generate`, `ai-setup`, `fuzz-*`, `chaos-test`, `cross-compile` |
| `.jokateko/config.toml` | This repo's Jokateko project config (columns, tags, server, CSP). Validate with `jokateko parse` |
| `internal/config/default.toml` | Compiled-in defaults and the reference config spec |
| `internal/store/sqlc.yaml` | sqlc code generation config |
| `web/biome.json` · `web/tsconfig.base.json` | Shared UI lint, format and TypeScript base config |
| `playwright.config.ts` · `playwright.screenshots.config.ts` · `tsconfig.json` (root) | E2E (including `@axe-core/playwright` accessibility) and screenshot suites, and typing for `tests/` |
| `.agents/agent-src/` · `.agents/mcp-src.json` · `.agents/hooks.json` · `.claude/settings.json` · `skills-lock.json` | AI agent tooling sources: custom agents, MCP servers, git-guard hooks, Claude plugins, and shared skills (outputs generated by `just ai-setup` are gitignored) |
| `README.md` · `AGENTS.md` (`CLAUDE.md` is a symlink) | User guide with the CLI reference; agent workflow rules |
| `.github/workflows/*.yml` · `.devcontainer/*` · `Dockerfile` | CI, devcontainer image and release builds |

## Rules

1. **Go code** lives in `internal/<package>/` (not importable from outside). Entry points only go in `cmd/`. Tests sit next to the code as `*_test.go`.
2. **UI code** lives in the `web/` pnpm workspace:
   - shared app code in `web/packages/ui/src/`:
     - store-free reusable UI components in `ui/` and reactive primitives in `primitives/`
     - app components by view (`components/board|calendar|strategies|glossary|modal|common`)
     - cascade-layered native CSS in `styles/` (`styles.css` entrypoint)
     - Solid 2.0 signal state in `state/`
     - transport interface and adapters in `transport/` (no direct `fetch` or `EventSource` outside `transport/`)
     - Valibot schemas in `schemas/`
     - pure helpers in `utils/`
     - generated Go types and their drift check in `types/`
     - unit tests as `*.test.ts` next to the code
   - embedded daemon app entrypoint and esbuild bundler in `web/apps/embedded/` (strictly non-PWA: no Service Worker, no Web App Manifest)
   - hosted `jokateko.dev/` PWA app in `web/apps/pwa/` (never embedded in the Go binary)
3. **E2E tests** go in `tests/e2e/*.spec.ts`, using `data-testid` selectors and `@axe-core/playwright` for accessibility checks.
4. **`.jokateko/`** is mutated only through the Jokateko MCP tools or the UI. Never edit it directly. `jokateko init` creates only the entity directories and `config.toml`.
5. **Documentation** lives in `.jokateko/strategies` and `.jokateko/glossary`, not in a `docs/` folder. The only root Markdown files are the README, contributor and security docs, and the agent instructions.
6. **Generated and build output** (`web/apps/embedded/dist/`, `web/apps/pwa/dist/`, `web/.agents/`, `bin/`, `dist-kanban/`, `test-results/`, `playwright-report/`, `.agents/agents/`, `.agents/mcp_config.json`, `.agents/skills/`, `.claude/agents/`, `.claude/skills/`, `.mcp.json`) is gitignored. Regenerate it, never commit it.
7. **New dependencies** in `go.mod` or `web/**/package.json` need explicit human approval.
