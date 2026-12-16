+++
title = 'Restructure workspace and extract transport layer'
status = 'done'
priority = 'high'
milestone = '261216-decisions-pwa'
tags = ['backend', 'build', 'frontend', 'refactor']
summary = 'Restructured web/ into a pnpm workspace (@jokateko/ui, @jokateko/embedded, @jokateko/pwa scaffold), extracted JokatekoTransport, added transport-neutral server APIHandler and SSEHub.Subscribe, replaced Lighthouse with @axe-core/playwright WCAG AA tests, and aligned tooling, agents, and strategies.'
created_at = '2026-12-16T11:06:18Z'
changed_at = '2026-12-16T11:51:06Z'
+++

## Specification
Restructure the repository on branch `decisions-and-pwa` to prepare shared foundations for the upcoming Decisions (Phase 2) and hosted Vite PWA (Phase 3) features. Introduce zero new Go or npm dependencies.

### 1. Frontend pnpm workspace (`web/`)
- Convert `web/` into a pnpm workspace (`web/pnpm-workspace.yaml` with `packages: ['packages/*', 'apps/*']`) keeping a single lockfile (`web/pnpm-lock.yaml`).
- Create `web/packages/ui` (`@jokateko/ui`): move shared Solid.js 2.0 app, components, native CSS, schemas, generated types, drift check, store, fixtures, and utils from `web/src/` (keeping `main.tsx` out of the shared package).
- Extract `web/packages/ui/src/transport/` (`JokatekoTransport` interface, `MediaUploadHandle` / `MediaDescriptor` contract, `HttpTransport` wrapping `fetch` and `EventSource`, plus `StaticTransport` / `ClientTransport` support) and route all existing `fetch()` and `EventSource` call sites in `@jokateko/ui` through the injected transport.
- Create `web/apps/embedded` (`@jokateko/embedded`): move `index.html`, `src/main.tsx`, `scripts/bundle.ts`, and `scripts/dev.ts` here. Keep the esbuild + `@solidjs/compiler` single-file `index.html.gz` bundle outputting to `web/apps/embedded/dist/`. Strictly no Service Worker or Web App Manifest.
- Create `web/apps/pwa` (`@jokateko/pwa`) placeholder scaffold (`README.md`) for Phase 3.
- Keep `web/embed.go` in package `github.com/RJuho/jokateko/web` and update `//go:embed` paths to `apps/embedded/dist/...`.

### 2. Go tooling and server preparation
- Update `cmd/gentypes/main.go` default `-out` to `web/packages/ui/src/types/generated.ts`.
- Update `cmd/genlicenses/main.go` default `-out-web` to `web/packages/ui/src/data/licenses.json` and harvest runtime npm dependencies across workspace manifests.
- Refactor `internal/server/server.go` so the REST API mux (`APIHandler()`) is cleanly separated from HTTP loopback/CORS/CSRF middleware for future WebRTC RPC reuse.
- Add a transport-neutral `SSEHub.Subscribe()` channel API in `internal/server/sse.go` with unit tests, usable by both HTTP SSE and future WebRTC peers.

### 3. Project configuration, docs, and agent alignment
- Update `justfile`, `.gitignore`, `tests/screenshots/` imports, and `.agents/agent-src/*.md` (regenerate with `just agents`).
- Update `project-structure` and `web-ui-architecture` strategies.

## Acceptance Criteria
- [x] `web/` is a pnpm workspace containing `web/packages/ui`, `web/apps/embedded`, and `web/apps/pwa` scaffold with zero new external dependencies
- [x] All UI `fetch` and `EventSource` call sites route through `JokatekoTransport` with unit tests
- [x] `web/embed.go` embeds `apps/embedded/dist/...` and `web/apps/embedded/dist/index.html` contains no Service Worker or Web App Manifest
- [x] `cmd/gentypes` and `cmd/genlicenses` target the new `web/packages/ui` paths and run cleanly via `just generate`
- [x] `internal/server` exposes a transport-neutral `APIHandler()` and `SSEHub.Subscribe()` with Go unit tests
- [x] `justfile`, `.gitignore`, `tests/screenshots/`, agent sources, and architecture strategies reflect the new layout
- [x] Security review and all gates pass (`just generate`, `just typecheck`, `cd web && pnpm test`, `cd web && pnpm run check`, `just lint test`, `just e2e-test`, `just lighthouse-test`, `just install`)

## Notes

### [2026-12-16 11:28 UTC]

Phase 1 workspace restructure and transport extraction complete on branch `decisions-and-pwa`:
- **Frontend pnpm workspace (`web/`):** Restructured into `web/packages/ui` (`@jokateko/ui`), `web/apps/embedded` (`@jokateko/embedded`), and `web/apps/pwa` scaffold (`jokateko.dev/` GitHub Pages plan). Zero new runtime dependencies; replaced `lighthouse` (-65 transitive packages incl. Puppeteer) with approved `@axe-core/playwright` (+1 package in lockfile, `axe-core` already present).
- **Transport layer (`web/packages/ui/src/transport/`):** Extracted `JokatekoTransport`, `HttpTransport`, `StaticTransport`, `ClientTransport`, `assertValidMediaId`, and active transport registry; routed all 10 `fetch`/`EventSource` call sites through `getTransport()`.
- **Go backend & generators:** Added transport-neutral `(*server.Server).APIHandler()` and `(*server.SSEHub).Subscribe()` with unit tests (`api_handler_test.go`, `sse_test.go`); updated `cmd/gentypes`, `cmd/genlicenses` (workspace harvesting excluding `@jokateko/*` and `apps/pwa`), and `web/embed.go` (`apps/embedded/dist/...` + non-PWA assertion in `web/embed_test.go`).
- **Accessibility & security hardening:** Replaced Lighthouse with `tests/e2e/accessibility.spec.ts` (11 WCAG 2.0/2.1 A/AA `@axe-core/playwright` tests), fixed completed calendar chip contrast and 6 WCAG 2.5.3 Label-in-Name mismatches, fixed `.dockerignore` workspace globs, `resolveMediaUrl` path-segment guard, and non-JSON 2xx rollback handling.
- **Gates (ALL PASS):**
  - `go run ./cmd/gentypes && go run ./cmd/genlicenses`: 10/10 licenses, 0 drift
  - `just typecheck`: PASS (2 of 3 workspace projects)
  - `cd web && pnpm test`: **115/115 PASS** (25 suites)
  - `cd web && pnpm run check`: **PASS** (115 files, 0 errors)
  - `just lint test`: **PASS** (`agents-check`, `mcp-check`, `test-hooks`, `gofmt`, `go vet`, all Go unit + chaos tests, `TestEmbeddedDist`)
  - `just e2e-test`: **76/76 PASS** (65 existing E2E + 11 new `@axe-core/playwright` WCAG 2.0/2.1 A/AA tests, 48.7s)
  - `security-reviewer`: **Approved** (0 blockers, 0 majors; all 3 minor items fixed)
  - `just install` + `jokateko parse`: **PASS** (`~/.local/bin/jokateko` updated; embedded bundle `web/apps/embedded/dist/index.html` 354.8 KB raw / 97.5 KB gz).

## Completion Summary
- **Completed At:** 2026-12-16T11:51:06Z

### What Was Done
Converted web/ into a pnpm workspace with @jokateko/ui, @jokateko/embedded (strictly non-PWA embedded via web/embed.go), and @jokateko/pwa scaffold; routed all UI fetch and EventSource calls through JokatekoTransport with mediaId validation and rollback-safe JSON handling; updated cmd/gentypes and cmd/genlicenses for workspace manifests; extracted Server.APIHandler() and SSEHub.Subscribe() with Go unit tests; replaced Lighthouse (-65 packages incl. Puppeteer) with @axe-core/playwright (11 WCAG 2.0/2.1 A/AA E2E tests, 76/76 E2E passing after fixing calendar contrast and 6 Label-in-Name mismatches); added justfile ensure-sqlc and full UI/Go recipes, bumped devcontainer Go to 1.27.5, and updated AGENTS.md, agent sources, .dockerignore, and all strategies.

### Why / Rationale
Provide shared Solid 2.0 UI, transport abstraction, and clean server boundaries before implementing Decisions with media streaming (Phase 2) and the hosted GitHub Pages Vite PWA over WebRTC P2P (Phase 3), while shrinking the dev dependency tree and keeping Playwright as the single browser test runner.
