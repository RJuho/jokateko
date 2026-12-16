+++
title = 'Replace Tailwind and daisyUI with native CSS'
status = 'done'
priority = 'medium'
tags = ['css', 'dependencies', 'frontend', 'refactor']
summary = 'Replaced Tailwind CSS and daisyUI with cascade-layered native CSS, native dialog and Popover API, and Swiss Grid + Liquid Glass design system; verified across all unit, E2E, Lighthouse, and security gates and merged into main.'
dependencies = ['261201-drop-tailwind-and-daisyui-for-vanilla-cs']
created_at = '2026-12-03T08:36:13Z'
changed_at = '2026-12-16T08:03:52Z'
+++

## Specification
Replace Tailwind CSS 4 and daisyUI 5 in `web/` with native CSS. Keep Preact, `@preact/signals`, `valibot`, `lucide-preact` and `mermaid`.

The research, the measurements and the maintainer decision are in task `261201-drop-tailwind-and-daisyui-for-vanilla-cs` (deep research of 2026-12-03). Read it first.

Baseline before the change (2026-12-03): `dist/index.html` 400 KB raw / 88 KB gzip; inlined CSS 185 KB raw / 27 KB gzip; 205 packages in `web/node_modules`; 520 `class=` attributes in 21 TSX components.

Rules:
- Do the work one component family at a time. After each step, all Web UI and e2e gates must pass.
- Do not add new dependencies. If you copy third-party CSS (for example typrose, MIT), keep its license header and add it to the bundled licenses list (`src/data/licenses.json`).
- Keep `data-testid` attributes. Change an e2e locator only to replace a daisyUI class with a `data-testid`.
- Keep the `data-theme` attribute and the theme IDs `sunset` (dark) and `winter` (light), so `state/theme.ts` and `mermaid.spec.ts` stay valid.
- Use features that are Baseline in Chrome, Firefox and Safari. Use newer features (anchor positioning, `<dialog closedby>`, `:open`, invoker commands, customizable `<select>`, `field-sizing`) only as progressive enhancement with a fallback. Check each feature with the `modern-web-guidance` skill before use.

## Steps
1. **Skills.** Make sure that the two skills are installed and available for the `web-coder` agent (and `e2e-tester` if useful):
   - `modern-web-guidance` (GoogleChrome).
   - `frontend-design` from the `claude-plugins-official` marketplace (`frontend-design@claude-plugins-official`).
   Check the `just skills` and `just claude-plugins` recipes, the skills list in the `web-coder` source in `.agents/agent-src/`, and the generated `.claude/agents/` and `.agents/agents/` files (`just agents`). Add the missing ones. Remove the `daisyui` skill from the agent and from the skill setup when step 9 is done. Gate: `just agents-check mcp-check test-hooks`.
2. **Browser floor.** Write down the supported browsers (proposal: the last two versions of Chrome, Edge, Firefox and Safari). Check the December 2026 Baseline status of anchor positioning, `<dialog closedby>`, `:open`, invoker commands and customizable `<select>`. Record the result in this task.
3. **Foundations.** Add `web/src/styles/` with `@layer reset, tokens, base, components, utilities`. Define design tokens: colours with `oklch()` and `light-dark()` (map `sunset` and `winter`), spacing, radius, font sizes, shadows, z-layers. Tailwind and daisyUI stay installed in this step, and the UI does not change.
4. **Prose.** Replace `@tailwindcss/typography` with `styles/prose.css` (copied typrose or our own). Keep the `.prose` class and the goldmark task-list rules from `src/styles.css`. Gate: `markdown-typography.spec.ts`.
5. **Modals to `<dialog>`.** Make one `Modal` component with `showModal()`, `::backdrop`, Escape and close handling, and focus return to the opener (`showModal()` does not return focus by itself). Move the 6 modals one at a time: `TaskDetailModal`, `TaskEditModal`, `CreateTaskModal`, `ColumnDetailModal`, `AboutModal`, the Mermaid viewer in `utils/mermaid.ts`. Replace `.modal-box` in `mermaid.spec.ts:161` with a `data-testid`. Check the stacking of the Mermaid overlay above a modal (top layer in place of `z-50`/`z-60`). Gates: `modal-state.spec.ts`, `mermaid.spec.ts`.
6. **Form controls.** CSS for `btn` (variants ghost, primary, sizes xs/sm, circle, square), `input`, `textarea`, `select`, `checkbox`, `toggle`, `join`. Use our own short class names and `data-*` attributes for variants. Gate: `form-fields.spec.ts`.
7. **Display components.** CSS for `badge`, `card`, `tabs`, `menu` and dropdowns (Popover API), `navbar`, `kbd`, `alert`, `loading`.
8. **Layout utilities.** Replace the Tailwind layout classes (`flex`, `grid`, `gap-*`, `p-*`, `m-*`, `text-*`, responsive `sm:`/`md:` prefixes) with component classes or a small set of our own utilities in `@layer utilities`. Use container queries where a component depends on its own width.
9. **Remove.** Remove `tailwindcss`, `daisyui`, `@tailwindcss/typography` and `bun-plugin-tailwind` from `web/package.json` and `bun.lock`, the plugin line in `web/bunfig.toml`, the Tailwind step in `scripts/bundle.ts` and `scripts/dev.ts`, `scripts/check-tailwind.ts` and the `check:tailwind` scripts. Remove the `daisyui` skill (step 1). Update `CLAUDE.md` (stack: Tailwind CSS → native CSS; daisyUI documentation link), the architecture strategy and the glossary where they name Tailwind or daisyUI. If a class lint is still necessary, use the Biome CSS lint or a small script for unknown class names.
10. **Measure and check.** Compare the CSS size, `index.html` size, package count and Lighthouse result with the baseline above, and write the numbers into this task. Check both themes, narrow and wide windows, and keyboard use (Tab, Escape, focus return) with Playwright screenshots. Let the `security-reviewer` agent review the `package.json` and `bun.lock` change.

## Acceptance Criteria
- [x] `modern-web-guidance` and `frontend-design` skills are installed and available for the `web-coder` agent
- [x] Browser floor and Baseline check recorded in this task
- [x] Cascade layers and design tokens for `sunset` and `winter` themes in `web/src/styles/`
- [x] Prose styling without `@tailwindcss/typography`
- [x] All 6 modals use native `<dialog>` with focus return to the opener
- [x] Form controls, display components and layout use native CSS only
- [x] `tailwindcss`, `daisyui`, `@tailwindcss/typography`, `bun-plugin-tailwind`, `check-tailwind.ts` and the `daisyui` skill are removed
- [x] Docs, strategies and glossary do not name Tailwind or daisyUI as the stack
- [x] Size, package count and Lighthouse numbers before and after recorded in this task
- [x] Gates pass: `just typecheck`, `cd web && bun test`, `cd web && bun run check`, `just e2e-test`, `just lint`

## Notes

### [2026-12-08 13:54 UTC]

Started execution on branch `ui-refactor`.

### Browser Floor & Baseline Check (Dec 2026, via Modern Web Guidance)
- **Browser floor:** Last two stable releases of Chrome, Edge, Firefox, and Safari.
- **Baseline Widely Available:** `<dialog>` + `showModal()`, `@layer`, `@container` (size), `color-scheme`, `oklch()`, `color-mix(in oklab)`.
- **Baseline Newly Available (within floor):** `light-dark()` (2024-05), `@starting-style` (2024-08), Popover API (2025-01), Invoker Commands (2025-12), `scrollbar-color` (2025-12), `field-sizing` (2026-06).
- **Limited Availability (progressive enhancement + fallback):** `<dialog closedby="any">` (no Safari -> pointerdown/pointerup outside-bounds fallback), CSS Anchor Positioning (no Firefox -> `@supports (position-area: block-end)` + lightweight JS fallback), customizable `<select>` (no Firefox -> native select styling), `overscroll-behavior: contain` on `::backdrop` (no Safari -> progressive enhancement).

### CSS Normalize Evaluation
No external normalize/reset library is needed. A minimal, targeted `@layer reset` (~35 lines targeting specific element types, no global `*` reset) handles cross-browser inconsistencies cleanly with zero dependencies.

### Visual Direction (Maintainer Decision, 2026-12-08)
- **Aesthetic:** Swiss Design + Brutalist Minimalism hybrid: crisp 1px hairlines, structured grid boxes, clear geometric shapes (sharp boxes + functional circles/pills), no drop shadows. Controls (search input, buttons) fill their allocated grid cells seamlessly so inputs and grid borders are unified.
- **Themes (3):** Light/White (`winter`, system light), Dark/Grey (`sunset`, system dark), and OLED Black (`black`, selectable by cycling the theme toggle).
- **Baseline (2026-12-08, Node + pnpm + esbuild):** `index.html` 372.8 KB raw / 83.7 KB gz; inlined CSS 162.3 KB raw / 24.2 KB gz; JS 209.8 KB raw / 59.1 KB gz; 233 pnpm store entries.
- **Rollout:** Remove Tailwind/daisyUI up front on `ui-refactor`, build the minimalist Swiss/Brutalist native CSS UI, verify all gates, then iterate visually with maintainer feedback before tuning CSS compression.

### [2026-12-08 16:56 UTC]

### Final Measurements & Verification (2026-12-08, branch `ui-refactor`)

#### Bundle & Dependency Comparison
| Metric | Before (2026-12-08, Tailwind 4 + daisyUI 5) | After (Native CSS + esbuild) | Delta |
|---|---:|---:|---:|
| Inlined CSS (raw / gzip) | 162.3 KB / 24.2 KB | **60.9 KB / 9.4 KB** | **-62.5% / -61.2%** |
| Inlined JS (raw / gzip) | 209.8 KB / 59.1 KB | **188.8 KB / 54.9 KB** | **-10.0% / -7.1%** |
| `web/dist/index.html` (raw / gzip) | 372.8 KB / 83.7 KB | **250.2 KB / 64.9 KB** | **-32.9% / -22.5%** |
| Direct npm deps (`dependencies` + `devDependencies`) | 15 | **11** (`-4`: `tailwindcss`, `daisyui`, `@tailwindcss/typography`, `@tailwindcss/cli`) | -4 |
| `web/pnpm-lock.yaml` | 542 package/snapshot entries | **432** (`-62` packages, `-580` lines) | -62 pkgs |
| Bundled licenses (`licenses.json`) | 13 (5 Go, 8 npm) | **10 (5 Go, 5 npm)** | -3 |

*(Note: CSS minification/compression tuning will be done after visual UI review per maintainer request.)*

#### Lighthouse Scores (`just lighthouse-test` — 11/11 PASS)
- `board`: Perf 96, A11y 96, BP 100, SEO 100
- `board-task`: Perf 96, A11y 95, BP 100, SEO 100
- `board-milestone`: Perf 96, A11y 96, BP 100, SEO 100
- `calendar-month`: Perf 100, A11y 96, BP 100, SEO 100
- `calendar-week`: Perf 100, A11y 100, BP 100, SEO 100
- `calendar-task`: Perf 100, A11y 95, BP 100, SEO 100
- `calendar-milestone`: Perf 100, A11y 96, BP 100, SEO 100
- `strategies`: Perf 100, A11y 96, BP 100, SEO 100
- `strategy-detail`: Perf 100, A11y 96, BP 100, SEO 100
- `glossary` & `glossary-term`: Perf 100, A11y 100, BP 100, SEO 100

#### Gates & Reviews
- `just typecheck`: PASS
- `cd web && pnpm test`: PASS (96/96 tests across 21 suites)
- `cd web && pnpm run check`: PASS (Biome 0 errors, 0 warnings)
- `just lint test`: PASS (`agents-check`, `mcp-check`, `test-hooks`, `gofmt`, `go vet`, all Go unit + chaos tests)
- `just e2e-test`: PASS (62/62 Playwright E2E tests, including 3-theme cycle and `<dialog>` Escape focus return)
- `security-reviewer`: 0 blockers, 0 new regressions (`pnpm audit`: 0 vulns, `govulncheck`: 0 vulns, CSP SHA-256 hashes verified). Hardening items fixed (`dev.ts` loopback + Host allowlist, `bundle.ts` replace assertions, `mermaid.ts` `cloneNode(true)`, `AboutModal.tsx` URL scheme allowlist).
- `just install`: installed `~/.local/bin/jokateko`.
- Ready for maintainer visual review & iteration on branch `ui-refactor`.

### [2026-12-08 17:43 UTC]

### UI Feedback Iteration v2 Completed (2026-12-08, branch `ui-refactor`)
Implemented all 5 feedback packages on top of the native CSS foundation:
1. **Reeded Glass + 4-state Theme (`system` default):** vertical fluted Reeded Glass CSS (`reeded-glass.css`) + zero-dep pointer/caret helper (`reededGlass.ts`); 4-state `ThemeToggle` (`system` Monitor -> `winter` Sun -> `sunset` Moon -> `black` OLED Contrast); added `arial_theme_system_label` to `default.toml` and `i18n.ts`.
2. **Header, Search & ModeIndicator:** cursor-following blue Reeded Glass across nav/action buttons, drifting dappled active state, icon-to-cursor search glow (hover pointer X & focus text caret X), `daemon`/`snapshot` removed from `ModeIndicator` (green/amber Reeded Glass in live mode, plain single-color surface in static/client modes).
3. **Milestones:** flush `fit-content` `Show completed` button with negative space to the right, gapless milestone strip, sticky left `X` close button (`milestones-hide-completed`), Reeded Glass hover/active cards.
4. **FilterBar & QuickNav:** gapless hairline FilterBar with always-visible sticky `Reset` (`disabled` when inactive), 3 distinct filter classes (max-size colored orbs with cursor-following colored Reeded Glass for Tables, 3-char ALL CAPS monospace Priorities, lowercase flush Tags); always-visible gapless QuickNav without numeric counts, `"X / Y tasks"` counter moved to right end of QuickNav (`board-task-counter`).
5. **Gapless Boards & Footer Removal:** edge-to-edge gapless Kanban columns with dappled Reeded Glass column headers (>7:1 WCAG contrast); deleted `Footer.tsx` and updated `about-licenses.spec.ts` & `web-ui-architecture` strategy.

**Updated measurements & gates:**
- `web/dist/index.html`: **260.4 KB raw / 67.1 KB gz** (CSS **68.6 KB raw / 10.7 KB gz**, JS **191.1 KB raw / 55.7 KB gz**).
- `just typecheck`, `cd web && pnpm test` (**100/100**), `cd web && pnpm run check` (**0 errors/warnings**), `just lint test`, `just e2e-test` (**64/64**), `just lighthouse-test` (**11/11**, Board Perf **99/100**, A11y **95–100**, BP **100**, SEO **100**), `just install` — **ALL PASS**.

### [2026-12-08 20:13 UTC]

### UI Feedback Iteration v3 Completed (2026-12-08, branch `ui-refactor`)
- Upgraded optical lens profile to **18px Concave Fluted Glass** (`--glass-flutes` + `backdrop-filter: blur(7px) saturate(1.38)`) paired with a multi-hue weaving **Aurora Mesh** (`@property` coprime `11s`/`17s` loops + `oklch` relative companion hues) on active/selected/live/column-header surfaces.
- Replaced per-track hover wash and search "loading bar" with a global self-terminating `rAF` JS engine (`initReededGlassEngine()`) projecting a tight localized spotlight (`62px × 52px`) seamlessly across 1px hairline borders with smooth RGB color interpolation (and localized caret spotlight in Search).
- Removed blinking dot from `ModeIndicator`, matched collapsed Milestones height (`36px` `--bar-height`) to FilterBar & QuickNav, and made disabled `RESET` 100% opaque (`opacity: 1`).
- Gates: `just typecheck`, `pnpm test` (**100/100**), `pnpm run check` (**0 errors/warnings**), `just lint test`, `just e2e-test` (**64/64**), `just lighthouse-test` (**11/11**, Perf **99–100**, A11y **95–100**, BP **100**, SEO **100**), `just install` — **ALL PASS**.

### [2026-12-08 22:28 UTC]

### UI Feedback Iteration v4 Completed (2026-12-08, branch `ui-refactor`)
- Refined optical surface to **Apple Liquid Glass** (`backdrop-filter: blur(10px) saturate(1.55) brightness(1.05)`, subtle specular rim, airy rounded lenses) with **monochromatic dappled color pools** (removed multi-hue shifts) and **half-size localized hover spotlight** (`32px × 28px`, projection radius `42px`).
- Removed hover blur/scale on Table/state color orbs so circles stay razor-sharp.
- Fixed horizontal scroll hover stickiness in `initReededGlassEngine()` via capture-phase `window` `scroll` listener + `document.elementFromPoint` re-hit-testing (covered by unit test & Playwright E2E test).
- Redesigned `.jk-column-header` with a full-height `var(--bg-canvas)` stadium pill and full-header-height circular `.jk-column-count`, revealing ~16px shimmering dappled Liquid Glass flanks on both left and right edges.
- Made `.jk-kbd` search shortcut hints (`Ctrl` / `K`) identical `26px × 26px` squares.
- Gates: `just typecheck`, `pnpm test` (**101/101**), `pnpm run check` (**0 errors/warnings**), `just lint test`, `just e2e-test` (**65/65**), `just lighthouse-test` (**11/11**, Perf **99–100**, A11y **95–100**, BP **100**, SEO **100**), `just install` — **ALL PASS**.

### [2026-12-08 22:58 UTC]

### UI Feedback Iteration v5 Completed (2026-12-08, branch `ui-refactor`)
- Slowed dappled Liquid Glass drift to calm `26s` / `38s` loops with gentler travel arcs.
- Implemented reactive PS2-style depth bloom on active/selected entry (`scale(0.32)` + `blur(16px)` + `opacity: 0` -> `scale(1)` + `blur(0px)` + `opacity: 1`) and smooth exit back into the distance on deactivation (`::before` active bloom cleanly separated from `::after` localized hover spotlight + glass lenses).
- Removed all `inset` top/bottom rim highlights (`box-shadow: none` everywhere).
- Anchored vivid continuous color wash + flank pools on `.jk-column-header` flanks so column colors stay strong and saturated on both sides across all 3 themes.
- Fixed `.jk-column-count` right arc from tapered crescent to a uniform 4-sided `1px` circular border tangent to `.jk-column-header-pill`.
- Gates: `just typecheck`, `pnpm test` (**101/101**), `pnpm run check` (**0 errors/warnings**), `just lint test`, `just e2e-test` (**65/65**), `just lighthouse-test` (**11/11**, Perf **99–100**, A11y **95–100**, BP **100**, SEO **100**), `just install` — **ALL PASS**.

### [2026-12-09 08:44 UTC]

### UI Feedback Iteration v6 Completed (2026-12-09, branch `ui-refactor`)
- Made Kanban column card lists completely flush (`padding: 0; gap: 0`) with cards stacked directly against each other and column edges separated by single `1px` hairlines.
- Reserved a consistent `4px` left gutter on every card (`transparent` normally, warning orange `var(--status-warning)` when blocked) and removed the `<Ban>` icon badge from the card header.
- Converted the card bottom bar (`.jk-task-card-footer`) into a flush full-width horizontal hairline grid of sharp cells (`0px` radius, `1px` vertical dividers) for criteria, target date (`TargetDateBadge variant="cell"`), milestone, and lowercase tags — removing floating rounded tag pills.
- Removed `<CircleCheck>` from card criteria progress (numbers only with `.jk-sr-only` context) and set `.jk-copy-id` `min-block-size: 1.5rem` (24px) for WCAG `target-size`.
- Fixed QuickNav horizontal scroll containment (`scrollToColumn()` scrolls `mainRef.current` directly + `overflow: clip` on root/shell wrappers, preventing Header/FilterBar from shifting horizontally) and added a Playwright regression test.
- Gates: `just typecheck`, `pnpm test` (**101/101**), `pnpm run check` (**0 errors/warnings**), `just lint test`, `just e2e-test` (**65/65**), `just lighthouse-test` (**11/11**, Perf **99–100**, A11y **95–100** (`board`/`board-milestone` **96**), BP **100**, SEO **100**), `just install` — **ALL PASS**.

### [2026-12-09 09:32 UTC]

v8 UI polish complete:
- Removed colorful hover background on TaskCard copy-ID button (text highlight only, min-block-size 1.5rem).
- Added flush boxed PriorityBadge (variant="cell") to both TaskCard and TaskDetailModal top metadata grid.
- Modernized TaskDetailModal into Swiss grid layout: softened dialog border to var(--rule), neutral canvas header/footer, neutral prose headings without accent color, edge-to-edge full-width dividers, 36px square Acceptance Criteria checkbox grid (clean empty cell space below checkbox on multi-line items while preserving inline flow), flush unindented Dependencies grid (2.25rem | 1fr | auto), and header-style .jk-glass-cell Delete / Edit Task footer buttons.
- Verified all gates: typecheck, 101/101 web unit tests, Biome check, just lint test, 65/65 Playwright E2E tests, and 11/11 Lighthouse routes (100/100 Accessibility on board, board-task, board-milestone, calendar-week, calendar-task, glossary, glossary-term). Rebuilt and installed binary with just install (web/dist/index.html 275.3 KB raw / 70.3 KB gz).

### [2026-12-09 10:02 UTC]

v9 UI polish complete (TaskDetailModal precision, animations, and mobile layout):
- Matched topbar Copy-ID horizontal padding to var(--space-3) (12px) and moved Created/Updated/Target timestamps into a dedicated flush Swiss hairline grid strip (side-by-side cells on desktop, full-width stacked rows on mobile).
- Added top-layer open/close animations (@starting-style + transition-behavior: allow-discrete + overlay, with data-closing + getAnimations() fallback for Firefox/Safari and exitingTask retention in TaskDetailModal) and smooth card-to-fullscreen resize transitions via interpolate-size: allow-keywords (respecting prefers-reduced-motion).
- Eliminated gaps and double hairlines across TaskDetailModal: 0px between Acceptance Criteria heading and checklist, exact 0px bottom overlap on single-line 36px checkbox rows, 0px between trailing checklist and Dependencies/Add Note, and single 1px hairline between Dependencies and Action Footer.
- Mobile (<= 639px): sticky FilterBar Reset renders as a 36x36 square RotateCcw icon button, task counter hides "tasks" for compact N / N display, open modal fills true 100vw x 100dvh full-screen with Maximize hidden, and Task ID sits on its own full-width left-aligned grid row.
- Verified all gates: typecheck, 101/101 web unit tests, Biome check, just lint test, 65/65 Playwright E2E tests, 11/11 Lighthouse routes (100/100 Accessibility on board, board-task, board-milestone, calendar-week, calendar-task, glossary, glossary-term), exact DOM measurements, and v9 desktop+mobile screenshots. Installed via just install (web/dist/index.html 280.3 KB raw / 71.3 KB gz).

### [2026-12-09 10:13 UTC]

v10 Swiss vertical-rail alignment complete:
- Added --modal-pad-x custom property on .jk-dialog-box (20px / var(--space-5) on desktop >= 640px; 12px / var(--space-3) on mobile <= 639px) and unified every TaskDetailModal band (topbar first cell, mobile Task ID row, title, tags first cell, summary, timestamps, section bars, prose, Add Note, dependencies header, footer actions) onto the same vertical rail.
- Verified exact 0.00px variance across all bands (20px desktop, 12px mobile), all gates passing (typecheck, 101/101 web unit tests, Biome check, just lint test, 65/65 Playwright E2E tests), and reinstalled binary with just install (web/dist/index.html 280.9 KB raw / 71.4 KB gz).

### [2026-12-09 10:30 UTC]

v11-v12 Calendar, Strategies, and Glossary Swiss Grid + Apple Liquid Glass refactor complete:
- Calendar: Nav-style flush toolbar grid with Liquid Glass active Month/Week controls, zero outer whitespace/borders, empty top-left corner cell, dedicated day header bars with Liquid Glass + buttons (clean centered day numbers on mobile Month view), 24px milestone bars, accessible outside-month contrast, and flush gapless task rows.
- Strategies: Centered gapless .jk-docs-frame keeping horizontal breathing room on both sides, Liquid Glass Tier strip with color swatches and flex-shrink: 0, and Tasks-style 4-row Swiss Grid strategy cards with full-bleed expandable prose.
- Glossary: Shared centered .jk-docs-frame with gapless 1-to-2 column .jk-glossary-grid and 4-row internal Swiss Grid inside every glossary card.
- Verification: 100/100 Lighthouse Accessibility across ALL 11 routes (11/11 Perf 99-100, A11y 100, BP 100, SEO 100; 8 routes at 100/100/100/100), 65/65 Playwright E2E tests, 101/101 web unit tests, Biome check, and just lint test all pass. Rebuilt and installed via just install (web/dist/index.html 286.9 KB raw / 72.2 KB gz).

### [2026-12-09 18:00 UTC]

v13 remaining modals modernization complete (CreateTaskModal, TaskEditModal, ColumnDetailModal, AboutModal):
- Unified all 5 modals on shared Swiss Grid primitives (.jk-modal-topbar, .jk-modal-grid-body, .jk-grid-field, .jk-grid-form-4, .jk-grid-form-2), --modal-pad-x vertical rail (20px desktop / 12px mobile), onExited animated closing (with synchronous useLayoutEffect form resets), block-size: fit-content content-hugging desktop height, and true 100vw x 100dvh mobile full-screen.
- Added Liquid Glass tabs, filters, repo/view actions, rotating details chevron, and missing .jk-dot[data-status="info"] indicator; prevented flex-shrinking of scrollable modal bands on mobile.
- Verified all gates: typecheck, 101/101 web unit tests, Biome check, just lint test, 65/65 Playwright E2E tests, 11/11 Lighthouse routes (100/100 Accessibility, 100 Best Practices, 100 SEO, 99-100 Performance), and v13 modal screenshots. Rebuilt and installed via just install (web/dist/index.html 297.5 KB raw / 73.4 KB gz).

### [2026-12-09 18:20 UTC]

Final CSS compression, deduplication & dead-code cleanup complete:
- Removed 24 unused CSS classes, unused button/badge/alert variants, and 9 unused CSS tokens across 14 stylesheets in web/src/styles/.
- Added short semantic border tokens (--b, --b-sub, --b-strong) replacing 158 repeated border declarations, stripped 55 redundant border-radius/box-shadow defaults (moved form control border-radius: 0 and button margin: 0 into reset.css), and consolidated repeated component selectors.
- Reduced inlined CSS by -16.2 KB (-16.5%) from 98.4 KB to 82.2 KB raw (13.2 KB gz), a -49.4% raw / -45.5% gz reduction vs Tailwind CSS v4 + daisyUI v5 (162.3 KB / 24.2 KB gz). Final single-file web/dist/index.html is 281.3 KB raw / 71.8 KB gz (-24.5% raw / -14.2% gz vs 372.8 KB / 83.7 KB gz).
- Final pre-commit verification: just lint test PASS, typecheck PASS, 101/101 web unit tests PASS, Biome PASS (0 errors/warnings), 65/65 Playwright E2E PASS, 11/11 Lighthouse routes PASS (100 Accessibility, 100 Best Practices, 100 SEO, 99-100 Performance), security-reviewer CLEAR (0 blockers, 0 majors, 0 vulns). Installed via just install.

## Completion Summary
- **Completed At:** 2026-12-16T08:03:52Z

### What Was Done
Removed tailwindcss, daisyui, @tailwindcss/typography, and related tooling; implemented cascade-layered native CSS in web/src/styles/ with three themes (winter, sunset, black) and system default, native <dialog> modals with focus return, and Popover API dropdowns; documented the design system in strategy web-ui-design-system and verified 100/100 Lighthouse Accessibility across all 11 routes.

### Why / Rationale
Reduce Web UI bundle size and npm supply-chain surface while using Baseline native web platform features for long-term maintainability.
