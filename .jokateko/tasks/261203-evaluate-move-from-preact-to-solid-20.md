+++
title = 'Evaluate move from Preact to Solid 2.0'
status = 'backlog'
priority = 'low'
tags = ['dependencies', 'frontend', 'refactor']
summary = 'Backlog: evaluate replacing Preact 11 + @preact/signals with Solid 2.0 (and optionally Kobalte) when the blockers are gone: a possible move from Bun to Node, lucide-solid and Kobalte Solid 2.0 support.'
dependencies = ['261203-replace-tailwind-and-daisyui-with-native']
created_at = '2026-12-03T08:36:41Z'
changed_at = '2026-12-03T08:36:41Z'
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
- [ ] Blockers checked again and the status recorded in this task
- [ ] Build path chosen (Bun plugin with `@solidjs/compiler`, or Node with Vite/Rsbuild) and the dependency count compared with Preact
- [ ] Go or no-go decision by the maintainer
