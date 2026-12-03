+++
title = 'Drop Tailwind and daisyUI for vanilla CSS'
status = 'done'
priority = 'medium'
tags = ['dependencies', 'frontend', 'refactor']
summary = 'Planned the frontend dependency refactor with a deep research. Decision: replace Tailwind CSS and daisyUI with native CSS, keep Preact, and put Solid 2.0 in the backlog.'
dependencies = ['261201-replace-makefile-with-justfile']
created_at = '2026-12-01T16:26:33Z'
changed_at = '2026-12-03T08:36:59Z'
+++

## Specification
Scope from the maintainer (2026-12-01):
- Remove Tailwind CSS and daisyUI. Use vanilla CSS for each component.
- Possible: replace Preact with vanilla JS, and lucide-preact with Lucide.

This task is the plan and the decision. The implementation is in follow-up tasks.

## Acceptance Criteria
- [x] Plan approved by the maintainer

## Research (2026-12-03)
Method: a deep-research workflow (6 search angles, 26 sources, 118 claims, 25 claims checked with a 3-vote adversarial check: 20 confirmed, 5 refuted), a separate check of Kobalte, and measurements of `web/`.

Measurements of `web/`:
- `dist/index.html`: 400 KB raw, 88 KB gzip. Inlined CSS: 185 KB raw, 27 KB gzip (46 % of the file), mostly daisyUI component and theme CSS.
- 21 TSX components (about 5.7k lines), 520 `class=` attributes. Most used daisyUI classes: `tab`, `modal`, `input`, `btn`, `badge`, `card`, `menu`, `toggle`.
- The 6 modals are class-toggled `div.modal.modal-open` (`TaskEditModal.tsx`, `CreateTaskModal.tsx`, `AboutModal.tsx`, `TaskDetailModal.tsx`, `ColumnDetailModal.tsx`, `utils/mermaid.ts`). No native `<dialog>`. The Popover API is used in 13 places.
- Preact hooks: `useState` 69, `useEffect` 26. `@preact/signals` in 4 files.
- e2e coupling to daisyUI is small: `mermaid.spec.ts:161` (`.modal-box`), `mermaid.spec.ts` (`data-theme` `sunset`/`winter`), `markdown-typography.spec.ts` (`.prose`).

Findings:
- Native `<dialog>` + `showModal()` gives top layer, `::backdrop` and an inert page (Baseline since 2022). It does not return focus to the opener by itself (refuted 0-3), so keep a small focus-return helper.
- The Popover API is Baseline since 2025-01-27. It does not position the popup next to its trigger.
- Invoker commands, `<dialog closedby>` and `:open` were still Interop 2026 focus areas. Anchor positioning was carried over to Interop 2026 (Firefox about version 147). Use these as progressive enhancement with fallbacks.
- `@tailwindcss/typography` can be replaced by plain CSS: typrose (MIT, about 370 lines, same `.prose` class names, very low adoption) copied into the repo, or our own stylesheet.
- Solid 2.0 is stable (2.0.4, 2026-11-25), but Bun has no documented Babel-free build path for Solid 2 JSX, `lucide-solid` 1.87.0 has peer `solid-js ^1.4.7`, and Kobalte 2.0.0 (2026-11-28) has 21 open `[solid2]` issues. Kobalte adds about 30 packages and does not use native `<dialog>` or `popover`.
- No measured experience reports (size, maintenance, LLM code quality) exist for a move away from Tailwind/daisyUI. The benefits are inferred from our measurements.

Key sources: https://web.dev/articles/baseline-in-action-dialog-popover, https://web.dev/blog/interop-2026, https://developer.chrome.com/blog/new-in-web-ui-io-2025-recap, https://github.com/answerdotai/typrose, https://github.com/solidjs/solid/releases, https://www.solidjs.com/llms.txt, https://github.com/kobaltedev/kobalte, https://unpkg.com/@dschz/bun-plugin-solid@1.0.4/README.md

## Decision (maintainer, 2026-12-03)
- Do the CSS refactor: drop Tailwind CSS, daisyUI, `@tailwindcss/typography` and `bun-plugin-tailwind`, and use native CSS. Task `261203-replace-tailwind-and-daisyui-with-native` has all the steps.
- Keep Preact and `@preact/signals`. Vanilla JS in place of Preact is not done.
- Solid 2.0 goes to the backlog: task `261203-evaluate-move-from-preact-to-solid-20`. Wait for a possible move to Node and for `lucide-solid` (and Kobalte) Solid 2.0 support.

## Completion Summary
- **Completed At:** 2026-12-03T08:36:59Z

### What Was Done
Did a deep-research workflow (26 sources, 25 claims checked by 3-vote adversarial verification: 20 confirmed, 5 refuted), a Kobalte/Solid 2.0 check and measurements of web/ (CSS 185 KB of the 400 KB index.html, 520 class attributes, 6 class-toggled modals, 126 hook calls). Recorded the findings and the decision in this task. Created task 261203-replace-tailwind-and-daisyui-with-native with 10 steps (step 1: install and enable the modern-web-guidance and frontend-design skills for web-coder) and the backlog task 261203-evaluate-move-from-preact-to-solid-20.

### Why / Rationale
Native CSS (dialog, Popover API, cascade layers, light-dark/oklch tokens) removes 4 build dependencies and most of the inlined CSS with low risk, and it does not depend on the framework. Solid 2.0 is too new for this project: Bun has no Babel-free Solid 2 build path, lucide-solid supports only Solid 1, Kobalte 2.0 has open Solid 2 bugs, and the dependency count would go up. A later move is easier after the CSS refactor.
