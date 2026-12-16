+++
title = 'Web UI design system'
tier = 3
tags = ['css', 'frontend', 'ui']
summary = "Design intent, visual invariants, and non-obvious CSS guardrails for Jokateko's Swiss Brutalist Grid and soft-fluted Liquid Glass Web UI."
+++

# Web UI design system

Design intent, visual invariants, and non-obvious CSS guardrails for the Jokateko Web UI. Exact sizes, timings, and tokens live in `web/packages/ui/src/styles/`; this strategy captures the **why** and the constraints that stylesheets alone do not state. Pair with *Web UI architecture* (tier 2).

## Design language

- **Structure — Swiss Design + Brutalist Minimalism:** Organize every view with opaque hairline dividers (`var(--b)`), sharp corners, zero drop shadows, gapless flush cells, and no application footer. Controls fill their grid cells edge-to-edge so inputs, tabs, and buttons share grid lines instead of floating inside padded boxes.
- **Rounded-shape exception:** Reserve circles and pills strictly for functional indicators (state/table color orbs, status dots, and the column-header stadium pill with its circular count badge). Keep cards, buttons, inputs, tags, and modals sharp.
- **Interaction — Soft-fluted Liquid Glass:** Interactive controls use a glossy, soft-fluted optical glass layer (`reeded-glass.css` and `reededGlass.ts` keep their original `reeded` file names, though the visual look moved past dense reeded stripes and dark-trough fluting to soft optical lenses).

## Visual and UX invariants

- **Single-hairline seams:** Never let touching elements stack into a double-thick divider. Collapse seams with single-sided borders or negative overlap on opaque `--rule` edges. Keep structural cell dividers neutral (`--rule`) on hover instead of darkening them.
- **One vertical alignment rail:** Align every horizontal band in a view or modal (metadata strips, titles, tags, timestamps, prose, and footer actions) to a single left edge — wider on desktop, tighter on mobile.
- **Differentiate filter classes by form, not labels:** States/Tables use crisp, unblurred color orbs + name; Priorities use fixed-length ALL CAPS monospace; Tags use lowercase variable-width cells.
- **Minimal visual noise:** Omit icons and words when geometry or numbers already communicate state. A continuous double-line left column channel fills orange for blocked cards (no blocked icon); card footers show numeric criteria counts (no checkbox icon); live mode uses colored Liquid Glass with no blinking dot or `daemon`/`snapshot` text (static/client modes stay solid); narrow mobile bars condense `RESET` to a square icon and omit `"tasks"` from counters.
- **Calm, monochromatic Liquid Glass motion:**
  - Hover is a compact localized spotlight tracking the pointer (or search caret, never a full-width fill bar) that crosses grid hairlines smoothly and interpolates color between adjacent controls. Horizontal scrolling must re-hit-test so hover glows never stick.
  - Active states bloom forward from depth on activation, recede on deactivation, and drift slowly in a single saturated base hue — no multi-hue rainbows, no grey wash-out, and no top/bottom inset rim highlights.
- **Themes and contrast separation:** Support the 4-state theme cycle (`system` default following OS preference → `winter` light → `sunset` dark grey → `black` OLED). Keep text tokens WCAG 2.0/2.1 AA compliant (verified with zero violations via `@axe-core/playwright` in `just e2e-test`): never mute text with container-wide `opacity`, and separate graphical accent tokens (such as `--status-blocked` for bright orange blocked bars in light theme) from darker text warning tokens (`--status-warning`).
- **Modal geometry:** Desktop modals hug their content height (animating smoothly on open, close, and maximize/restore). Mobile modals open full-screen with no outer gap, hide the maximize control, and move long task IDs to their own row.

## Technical guardrails

- **Native CSS only:** Do not add CSS frameworks or external normalize libraries. Keep the fixed cascade order (`@layer reset, tokens, base, components, utilities`), use the semantic border shorthands (`--b`, `--b-sub`, `--b-strong`), avoid repeating browser defaults, and delete unused classes/tokens during refactors.
- **No nested `:has()`:** CSS Selectors Level 4 invalidates nested `:has()`. Flatten relative selectors to a single `:has(...)` level.
- **Goldmark checklist flow:** Do not set `display: grid` directly on markdown checklist `<li>` elements, because inline `<code>`/`<strong>`/`<a>` nodes break into grid items. Keep `<li>` block-formatted with a positioned square checkbox column so multi-line text leaves clean empty space underneath.
- **Scroll containment and flex safety:** Use `overflow: clip` on root/shell wrappers and direct `scrollTo()` on horizontal quick-nav containers instead of `scrollIntoView()` so the page viewport never shifts horizontally. Keep `flex-shrink: 0` on direct bands inside scrollable flex modal bodies.
- **Accessibility and platform fallbacks:** Respect `prefers-reduced-motion` and `forced-colors: active`, keep interactive controls at WCAG touch-target minimums, and maintain non-Chromium fallbacks for top-layer dialog exit animations and popover anchor positioning.
