+++
title = 'Web UI architecture'
tier = 2
tags = ['frontend']
summary = 'Solid.js 2.0 pnpm workspace (@jokateko/ui, @jokateko/embedded, @jokateko/pwa) with native CSS, JokatekoTransport abstraction, Valibot validation, SRI-pinned Mermaid, and Playwright + axe-core testing.'
+++

# Web UI architecture

## Stack

Solid.js 2.0 (`solid-js` + `@solidjs/web`), Valibot, native cascade-layered CSS (`web/packages/ui/src/styles/`), native `<dialog>` and HTML Popover API, `@lucide/solid` icons, Mermaid. Organized as a pnpm workspace under `web/` (`packages/ui`, `apps/embedded`, `apps/pwa`). The embedded daemon UI (`@jokateko/embedded`) is compiled with `@solidjs/compiler` (native Oxc/Rust JSX compiler via `web/scripts/solid-plugin.ts`) and bundled with Node v26, pnpm, and `esbuild`. Lint and format with Biome (`pnpm run check`). Exact versions are in `web/package.json`, `web/packages/ui/package.json`, and `web/pnpm-lock.yaml`, and new UI dependencies need human approval. `npm` is blocked by `web/.npmrc` (`engine-strict=true`), `engines.npm`, and `web/scripts/assert-pnpm.mjs`.

## Shared UI, multiple hosts

The shared `@jokateko/ui` package runs inside two distinct hosts:
- **`@jokateko/embedded` (`web/apps/embedded`):** Built by `web/apps/embedded/scripts/bundle.ts` into **one** self-contained `index.html` with inlined CSS and JS, embedded in the Go binary via `web/embed.go`. Strictly **not** a PWA (no Service Worker, no Web App Manifest). Boots in `live`, `static`, or `client` mode.
- **`@jokateko/pwa` (`web/apps/pwa`, Phase 3):** Standalone hosted Vite PWA deployed to `jokateko.dev/` via GitHub Pages (never embedded in Go), connecting to a local `jokateko serve` daemon over WebRTC P2P (`p2p` mode).

`state/bootstrap.ts` chooses the mode at startup:

```mermaid
flowchart TD
    Start["App boots"] --> Q0{"Injected P2P transport?"}
    Q0 -- yes --> P2P["p2p: WebRTC DataChannels<br/>(jokateko.dev PWA)"]
    Q0 -- no --> Q1{"#jokateko-data holds a snapshot?"}
    Q1 -- yes --> Static["static: read-only snapshot<br/>(jokateko build)"]
    Q1 -- no --> Q2{"served over http(s)?"}
    Q2 -- yes --> Live["live: HttpTransport REST + SSE<br/>(jokateko serve)"]
    Q2 -- no --> Client["client: browser-only,<br/>state persisted in localStorage"]
```

- **Snapshot injection.** The embedded bundle contains `<script id="jokateko-data" type="application/json">/* JOKATEKO_PAYLOAD_PLACEHOLDER */</script>`. `serve` sends it untouched. `internal/exporter` replaces the placeholder with the snapshot JSON (tasks, milestones, strategies, glossary, decisions with `available: false` and zero embedded binary/base64 media, and UI-facing config). Go never builds the UI's HTML, CSS or JS; it only inserts fixed meta/payload tags.
- **Static** hides every edit control (including `DecisionComposer`) and shows the `mode-indicator-static` badge. Media items render cleanly as `alt`-text cards with zero network requests. Search, filters, routing and modals still work offline. **Client** shows `mode-indicator-client`, and **live** shows `mode-indicator-live`.
- **Live** reconnects SSE with backoff and applies `task|milestone|strategy|glossary|decision.created|updated|deleted` events to the signal store. After a dropped connection it reloads the board and entities on reconnect.
- A new UI-facing config field must reach **both** paths: `model.SnapshotConfig` (static) and `model.BoardState` from `/api/board` (live). See *UI translations and project locale*.

## Code layout (`web/packages/ui/src`)

| Path | Contents |
|---|---|
| `App.tsx`, `index.ts`, `router.ts` | Shared root component (accepts optional `transport`), public package exports, hash router |
| `transport/` | Half-duplex `JokatekoTransport` interface (`request`, `subscribe`, `resolveMediaUrl` — no browser upload), `createHttpTransport` (`fetch` + `EventSource` backoff), `createStaticTransport`, `createClientTransport`, safe `assertValidMediaId`, and transport registry |
| `styles.css`, `styles/` | Cascade-layered native CSS (`reset`, `tokens`, `base`, `prose`, `components/` including `reeded-glass.css`, `views/` including `decisions.css`, `utilities`) and 3 visual themes (`winter` light, `sunset` dark grey, `black` OLED) with `system` default |
| `ui/` | Store-free, props-only reusable Solid 2.0 UI components (`Modal` + async `<dialog>` close tracker `modalClose.ts`, `Badge` pills, `CopyButton`, `MarkdownContent`, `renderIcon`) |
| `primitives/` | Store-free reusable Solid 2.0 reactive primitives (`createClipboardCopy`, `createMermaidEffect`) |
| `components/board` | `KanbanBoard`, `Column`, `TaskCard`, `MilestoneCards` |
| `components/calendar` | Month and ISO-week calendar (`CalendarView`, `CalendarHeader`, `CalendarMonthGrid`, `CalendarWeekGrid`) |
| `components/decisions` | `DecisionsView`, `DecisionComposer` (single/multi-select cards with coexisting `Recommended` and `Current` badges, active-only Mermaid preview), `MediaGallery` (native `<dialog>` image lightbox, `normal`/`autoplay-loop` Range video honoring `prefers-reduced-motion`, zero-network `alt`-text missing-media cards), `DecisionStatusBadge` |
| `components/strategies`, `components/glossary` | Tiered strategy list and glossary (each displaying linked Decision chips) |
| `components/modal` | Task detail (with linked Decision chips) / edit / create (`TaskFormFields`), column details, About + licenses |
| `components/common` | Header (with live pending Decisions badge), FilterBar, thin store-wired `Badge` adapters, `Modal` re-export, 4-state theme toggle, mode indicator, validation banner |
| `state/` | Solid 2.0 signal store (including reactive `referencedByDecisionIds` and `decisionsLinkedTo`), bootstrap, SSE facade delegating to `getTransport().subscribe`, localStorage persistence, theme |
| `schemas/models.ts` | Valibot schemas; the UI's types are inferred from them |
| `utils/` | i18n, dates (Intl), sorting, search, criteria parsing, `media.ts` (formatting, reduced-motion, safe URL resolution, Mermaid block extraction), Reeded Glass helper, Mermaid loader and renderer, `taskApi.ts` |
| `types/generated.ts` | Output of `cmd/gentypes` mirroring Go JSON (`just generate`). Not imported by app code |
| `types/drift.ts` | Type-level check that each Valibot schema matches its Go model (`pnpm run typecheck`) |

Routes are hash-based deep links: `#board`, `#task/<id>`, `#milestone/<id>`, `#calendar[/YYYY-MM | /YYYY-Www][/task/<id> | /milestone/<id>]`, `#strategies`, `#strategy/<id>`, `#glossary`, `#glossary/<id>`, `#decisions`, `#decision/<id>`.

## Rules

1. **Validate everything that comes from outside** (snapshot, REST, SSE, P2P, localStorage) with `v.safeParse`. On failure, show the non-fatal `validation-error-banner` and keep rendering whatever parsed. Never crash the board.
2. **All network and stream I/O goes through `transport/`.** Never call raw `fetch('/api/...')` or `new EventSource(...)` outside `web/packages/ui/src/transport/`. Use `getTransport().request(...)`, `getTransport().subscribe(...)`, and `getTransport().resolveMediaUrl(...)`.
3. **Shared state lives in signals** in `state/store.ts`, and board and entity loading happens there.
4. **Every testable element has a `data-testid`**. Selectors in tests use only these.
5. **No inline handlers or remote assets.** Both `serve` (HTTP header) and static exports (`<meta http-equiv>`) carry the CSP from `internal/csp` (including `img-src` and `media-src`).
6. **Server-rendered HTML (`body_html`, `question_html`, `answer_html`, `description_html`) is the only HTML from data**, inserted via `ui/MarkdownContent.tsx`. Mermaid composer previews extract fenced ` ```mermaid ` blocks and mount them via `textContent` before calling `renderMermaidDiagrams()` (`securityLevel: 'strict'`).
7. **User-visible strings go through `t()`.** Dates go through Intl with `uiLocale()`.
8. The visual design follows a Swiss Design + Brutalist Minimalism grid aesthetic paired with a Reeded Glass interaction layer across 4 theme modes (`system`, `winter`, `sunset`, `black`).
9. **Schema changes go with Go model changes.** Run `just generate` and update `schemas/models.ts` until `pnpm run typecheck` passes.
10. **Follow Solid 2.0 idioms** documented in `web/packages/ui/node_modules/solid-js/CHEATSHEET.md` and the `solid-2.0` / `reactivity-diagnostics` skills: never destructure props, use two-arg `createEffect(compute, apply)` and `onSettled` for lifecycle, keep `ui/` and `primitives/` store-free, and handle async `<dialog>` `close` events with `createModalCloseTracker()`.

## Embedded build output (`web/apps/embedded/dist`, gitignored, embedded)

| File | Purpose |
|---|---|
| `index.html.gz` | The single-file app (gzip level 9), served with `Content-Encoding: gzip` when accepted |
| `hashes.json`, `script.sha256`, `style.sha256` | Build-time record of the inline script and style hashes |
| `mermaid.min.js.gz`, `mermaid.json` | Mermaid runtime and `{version, integrity}` |

`just ui-build` compiles `web/apps/embedded/dist` with `pnpm run build` (`esbuild` + `@solidjs/compiler`, `conditions: ['solid', 'browser']`). `pnpm run dev` (port 4321) serves the embedded UI via Node with on-demand rebuilds and proxies `/api` to `jokateko serve`.

## Mermaid (lazy, pinned, SRI-verified)

Mermaid is ~95 % of the JavaScript, so it is **not** in the app bundle. `utils/mermaidLoader.ts` loads it when the first diagram renders (`serve` embedded asset, `build --mermaidjs=cdn|bundled|none`). When `mermaidSource() === 'none'`, diagrams remain raw code blocks and `DecisionComposer` hides all Mermaid authoring controls.

## Testing

- **Types:** `pnpm run typecheck` (`tsc --noEmit` across `@jokateko/ui` including `types/drift.ts` and `@jokateko/embedded`).
- **Unit:** `node:test` (`just ui-test`) next to the code (`*.test.ts`).
- **E2E & Accessibility:** Playwright (`just e2e-test`) in `tests/e2e/` against a real `bin/jokateko` and seeded temporary workspaces, covering live, static, Decisions + HTTP 206 Range media + MCP unread changes, and WCAG 2.0/2.1 A/AA audits via `@axe-core/playwright` across `winter`, `sunset`, and `black` themes.
