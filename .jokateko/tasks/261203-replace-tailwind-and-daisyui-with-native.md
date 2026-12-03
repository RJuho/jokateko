+++
title = 'Replace Tailwind and daisyUI with native CSS'
status = 'backlog'
priority = 'medium'
tags = ['css', 'dependencies', 'frontend', 'refactor']
summary = 'Remove Tailwind CSS, daisyUI, @tailwindcss/typography and bun-plugin-tailwind from the Web UI and use native, cascade-layered CSS, with native <dialog> and the Popover API. Keep Preact. Plan and research are in task 261201-drop-tailwind-and-daisyui-for-vanilla-cs.'
dependencies = ['261201-drop-tailwind-and-daisyui-for-vanilla-cs']
created_at = '2026-12-03T08:36:13Z'
changed_at = '2026-12-03T08:36:41Z'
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
- [ ] `modern-web-guidance` and `frontend-design` skills are installed and available for the `web-coder` agent
- [ ] Browser floor and Baseline check recorded in this task
- [ ] Cascade layers and design tokens for `sunset` and `winter` themes in `web/src/styles/`
- [ ] Prose styling without `@tailwindcss/typography`
- [ ] All 6 modals use native `<dialog>` with focus return to the opener
- [ ] Form controls, display components and layout use native CSS only
- [ ] `tailwindcss`, `daisyui`, `@tailwindcss/typography`, `bun-plugin-tailwind`, `check-tailwind.ts` and the `daisyui` skill are removed
- [ ] Docs, strategies and glossary do not name Tailwind or daisyUI as the stack
- [ ] Size, package count and Lighthouse numbers before and after recorded in this task
- [ ] Gates pass: `just typecheck`, `cd web && bun test`, `cd web && bun run check`, `just e2e-test`, `just lint`
