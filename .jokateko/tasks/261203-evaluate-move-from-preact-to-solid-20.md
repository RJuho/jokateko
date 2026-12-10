+++
title = 'Evaluate move from Preact to Solid 2.0'
status = 'done'
priority = 'low'
tags = ['dependencies', 'frontend', 'refactor']
summary = 'Evaluated and migrated the Jokateko Web UI from Preact 11 to Solid.js 2.0 (solid-js 2.0.5, @solidjs/web 2.0.5, @lucide/solid 1.89.0, @solidjs/compiler 2.0.4 + esbuild), extracted reusable store-free UI primitives, enabled Solid 2.0 agent skills and package resources, and removed all Preact dependencies and references.'
dependencies = ['261203-replace-tailwind-and-daisyui-with-native']
created_at = '2026-12-03T08:36:41Z'
changed_at = '2026-12-10T11:16:35Z'
+++

## Specification
The maintainer decided on 2026-12-03 to keep Preact for now (task `261201-drop-tailwind-and-daisyui-for-vanilla-cs`). Solid 2.0 is interesting because it says it is "built to be written by agents" (dev diagnostics with codes, source locations and fix suggestions; https://www.solidjs.com/llms.txt), and the maintainer has good experience with Solid 2.0 and Kobalte in agentic coding.

Do this task after the native CSS refactor (`261203-replace-tailwind-and-daisyui-with-native`). Plain CSS with native `<dialog>` and `popover` carries over to Solid without change.

Blockers on 2026-12-03 (check them again before you start):
- **Build.** Bun's bundler has no documented Babel-free path for Solid 2 JSX. The community plugins (`@dschz/bun-plugin-solid`, `bun-plugin-solid`) use Babel and target Solid 1. The Solid 2 native compiler (`@solidjs/compiler`, Rust/OXC, prebuilt binaries per platform) is used by the Vite and Rsbuild plugins. A possible move of the web build from Bun to Node (Vite or Rsbuild) removes this blocker.
- **Icons.** `lucide-solid` 1.87.0 has peer `solid-js ^1.4.7`. Wait for Solid 2.0 support, or use our own icon module.
- **Kobalte.** `@kobalte/core` 2.0.0 (2026-11-28) supports Solid 2, but it had 21 open `[solid2]` issues (Dialog Escape/outside click #755, Dialog unmount #813, Popover focus #817, axe findings in Toast #820 and DropdownMenu #823). It adds about 30 packages and does not use native `<dialog>`/`popover`. Use it only for complex widgets that native HTML does not cover.
- **Effort.** About 126 hook calls (`useState` 69, `useEffect` 26, `useRef` 17, `useMemo` 14) in 21 components. This is a rewrite of the component logic, not an import change.

## Acceptance Criteria
- [x] Blockers checked again and the status recorded in this task
- [x] Build path chosen (Bun plugin with `@solidjs/compiler`, or Node with Vite/Rsbuild) and the dependency count compared with Preact
- [x] Go or no-go decision by the maintainer

## Notes

### [2026-12-10 07:42 UTC]

### Phase 0 & Phase 1 Status (2026-12-10, branch `ui-refactor-solid`)

**Preact 11.2.0 Baseline:**
- HTML: 281.44 KB raw / 71.88 KB gzip-9
- CSS: 82.34 KB raw / 13.13 KB gzip-9
- JS: 198.49 KB raw / 58.06 KB gzip-9
- Go binary: 16.00 MB (16,777,376 B)
- `pnpm run build`: ~558–763 ms | `just typecheck`: ~685 ms
- Lighthouse (11 views): Performance 99–100, Accessibility 100, Best Practices 100, SEO 100

**Blockers Re-checked (All Resolved):**
- **Build:** Web build already moved from Bun to Node v26 + pnpm + `esbuild`. `@solidjs/compiler@2.0.4` (native Oxc/Rust compiler, zero JS deps, platform prebuilt binaries + wasm32-wasi fallback) integrates directly into `esbuild` via `web/scripts/solid-plugin.ts` (no Vite needed).
- **Icons:** `@lucide/solid@1.89.0` supports Solid 2.0 (`peerDependencies: { "solid-js": "^2.0.0-rc.0" }`, `sideEffects: false`) and compiles cleanly from its `"solid"` JSX source condition via `@solidjs/compiler`.
- **Kobalte:** `@kobalte/core@2.1.0` supports Solid 2.0, but is not needed because the native CSS refactor already uses native `<dialog>` and HTML Popover API.
- **Node unit tests:** `solid-js` exports an SSR server build under the default `node` condition; running `node:test` with `--conditions=browser --conditions=development` enables full Solid 2.0 browser reactivity plus dev-mode diagnostics in unit tests.

### [2026-12-10 08:15 UTC]

### Solid.js 2.0 Evaluation Results (2026-12-10, branch `ui-refactor-solid`)

**Build Path Chosen:** Node v26 + pnpm + `esbuild` + native `@solidjs/compiler@2.0.4` via `web/scripts/solid-plugin.ts` (no Vite, no Babel, no Kobalte). Preserves single-file HTML assembly, CSP SHA-256 hashes, Mermaid SRI pinning, and `dev.ts` reverse proxy.

#### Side-by-Side Comparison: Preact 11.2.0 vs Solid.js 2.0.5

| Metric | Preact 11.2.0 (`ui-refactor`) | Solid.js 2.0.5 (`ui-refactor-solid`) | Delta |
|---|---:|---:|---:|
| **JS bundle (raw)** | 198.49 KB | 270.31 KB | +71.82 KB (+36.2%) |
| **JS bundle (gzip-9)** | 58.06 KB | 82.77 KB | +24.71 KB (+42.6%) |
| **CSS bundle (raw / gzip-9)** | 82.34 KB / 13.13 KB | 82.34 KB / 13.13 KB | 0 KB |
| **Single-file `index.html` (raw)** | 281.44 KB | 353.25 KB | +71.81 KB (+25.5%) |
| **Single-file `index.html` (gzip-9)** | 71.88 KB | 96.73 KB | +24.85 KB (+34.6%) |
| **Go binary (`bin/jokateko`)** | 16.00 MB (16,777,376 B) | 16.06 MB (16,842,912 B) | +64 KB (+0.4%) |
| **Direct runtime deps** | 5 | 5 | 0 |
| **Direct devDeps** | 6 | 7 (+`@solidjs/compiler`) | +1 |
| **Lockfile total packages** | 268 | 284 | +16 (incl. 11 optional compiler/WASM pkgs) |
| **`pnpm run build` time** | ~558–882 ms | ~622–806 ms | parity |
| **`just typecheck` time** | ~685 ms | ~858 ms | +173 ms |
| **Lighthouse Scores (11 views)** | Perf 99–100, A11y 100, BP 100, SEO 100 | Perf 99–100, A11y 100, BP 100, SEO 100 | identical |
| **Lighthouse avg FCP / LCP** | 270.7 ms / 399.5 ms | 324.5 ms / 418.4 ms | +53.7 ms / +18.9 ms |
| **Lighthouse avg JS Bootup** | 18.71 ms | 14.15 ms | **-4.56 ms (-24% faster)** |
| **Lighthouse avg TBT / CLS** | 0 ms / 0.03 | 0 ms / 0.03 | identical |
| **Playwright E2E** | — | **65/65 pass** (31.4s, 0 console errors) | green |
| **Web unit tests (`node:test`)** | 101 pass | **105/105 pass** (browser+dev mode, 0 diagnostics) | +4 tests |
| **Security audit** | — | **0 vulnerabilities** (`pnpm audit`, `govulncheck`, `supply-chain-risk-auditor`), 0 Blocker findings | green |

#### Where the +71.8 KB Raw JS Comes From (esbuild metafile)
- `@solidjs/signals` (38.43 KB) + `@solidjs/web` (14.45 KB) + `solid-js` (1.59 KB) = **54.47 KB raw** (Solid 2.0's full async/transition/store/projection reactive graph; `seroval` and `csstype` are 0 B / completely tree-shaken).
- `@lucide/solid` = **15.74 KB raw** (each compiled icon emits DOM template cloning + `spread()` + per-path `vector-effect` effects vs Preact's compact VDOM arrays).
- Compiled component templates (`src/components/*` + `src/ui/*`) = **109.62 KB raw**.

#### Modularity Extracted
- 9 store-free reusable files (844 lines) in `web/src/ui/` (`Modal`, `Badge`, `CopyButton`, `MarkdownContent`, `renderIcon`) and `web/src/primitives/` (`createClipboardCopy`, `createMermaidEffect`), plus split `CalendarHeader`/`CalendarMonthGrid`/`CalendarWeekGrid` and shared `TaskFormFields`.

Ready for maintainer go/no-go decision (criterion #3). If accepted, follow up with `AGENTS.md` §2, `web-ui-architecture` strategy, and `internal/config/default.toml` (`about_overview_text`).

## Completion Summary
- **Completed At:** 2026-12-10T11:16:35Z

### What Was Done
1. Verified all prior blockers resolved: Node v26 + pnpm + esbuild integrates directly with @solidjs/compiler@2.0.4 via web/scripts/solid-plugin.ts (no Vite or Babel), @lucide/solid@1.89.0 supports Solid 2.0 with sideEffects: false, and native <dialog>/Popover API replaces Kobalte.
2. Benchmarked Preact 11.2.0 vs Solid.js 2.0.5 across bundle sizes, binary size, lockfile count, build timings, and all 11 Lighthouse views (Performance 99-100, Accessibility/Best Practices/SEO 100; JS bootup 24% faster: 18.7 ms -> 14.2 ms; single-file HTML 71.9 KB -> 96.7 KB gzipped; Go binary +64 KB).
3. Rewrote the Web UI modularly in Solid.js 2.0 with store-free reusable primitives in web/src/ui/ (Modal, Badge pills, CopyButton, MarkdownContent, renderIcon) and web/src/primitives/ (createClipboardCopy, createMermaidEffect), split CalendarView into CalendarHeader/CalendarMonthGrid/CalendarWeekGrid, extracted shared TaskFormFields, and updated web/scripts/bundle.ts to prune stale web/dist/ files.
4. Enabled Solid 2.0 agent skills (solid-2.0 and reactivity-diagnostics in skills-lock.json, plus solid-2.0-cheatsheet from solid-js via pnpm permissions in web/pnpm-workspace.yaml and justfile skills linking), updated cmd/genagents to allow dotted skill names, updated .agents/agent-src/web-coder.md, AGENTS.md, default.toml, strategies (web-ui-architecture, project-structure, agent-team), licenses.json, and all tests (105/105 web unit tests, all Go tests, 65/65 Playwright E2E tests, 11/11 Lighthouse audits, 0 vulnerabilities).

### Why / Rationale
The maintainer approved permanently adopting Solid.js 2.0 after comparing bundle size, Lighthouse performance, runtime JS bootup speed (-24%), modular architecture, and agent-grade dev diagnostics (CHEATSHEET.md, skills/, and dev diagnostic codes). Keeping esbuild + @solidjs/compiler avoids adding Vite/Rollup bloat while preserving single-file HTML bundling, strict hash-based CSP, and SRI-pinned Mermaid loading.
