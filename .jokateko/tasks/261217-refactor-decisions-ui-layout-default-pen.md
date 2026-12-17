+++
title = 'Refactor Decisions UI layout, default Pending tab, and post-submit queue strip'
status = 'in_review'
priority = 'medium'
milestone = '261216-decisions-pwa'
tags = ['frontend', 'ui']
summary = 'Default Decisions to Pending (All tab last), fix timestamp alignment and double border, add post-submit horizontal waiting Decisions strip with all-done message, and remove 72ch prose width cap.'
created_at = '2026-12-17T09:24:02Z'
changed_at = '2026-12-17T09:35:19Z'
+++

## Specification
Refactor the Decisions Web UI based on initial dogfooding feedback:

1. **Default Pending tab & All last:** In `DecisionsView.tsx`, set the default status filter to `pending` and order the status filter tabs as: `Pending`, `Answered`, `Resolved`, `Dismissed`, `All`.
2. **Timestamps alignment & single-hairline divider:** In `DecisionDetail`, align `.jk-task-detail-timestamps` on the left edge to `--doc-pad-x` (matching `.jk-docs-header`, tags, and section bars on both desktop and mobile) and remove the double-thick 2px divider below `.jk-task-detail-timestamps` (keeping every seam inside `.jk-decision-detail` strictly 1px).
3. **Next Waiting Decisions horizontal strip after submit:** After submitting an answer in `DecisionComposer.tsx`, display a band immediately below `.jk-decision-composer-actions` showing:
   - When other `pending` Decisions remain: a horizontal x-scroll card strip (matching `MilestoneCards` on the Board view) so the user can jump straight to the next waiting Decision.
   - When no `pending` Decisions remain: a clear completion message (`"All done, no decisions waiting right now."`) via `t()`.
   - Add matching translation keys to both `web/packages/ui/src/utils/i18n.ts` and `internal/config/default.toml`.
4. **Full available prose width:** Remove the `72ch` `max-inline-size` cap on `.jk-decision-prose-pad .prose` (plus `.jk-decision-option-desc .prose` and `.jk-decision-mermaid-preview .prose`) in `web/packages/ui/src/styles/prose.css` so Decision content uses all available space inside `.jk-docs-frame`.

## Acceptance Criteria
- [x] Decisions view opens on the `Pending` filter by default and places the `All` tab last
- [x] `.jk-task-detail-timestamps` inside Decision detail aligns flush with the `--doc-pad-x` left rail on desktop and mobile with a single 1px hairline border above and below
- [x] Submitting a Decision answer reveals a horizontal scroll strip of remaining waiting Decisions below `.jk-decision-composer-actions` (clicking navigates to that Decision), or shows `"All done, no decisions waiting right now."` when none remain
- [x] `.jk-decision-prose-pad .prose` uses full available width (`max-inline-size: none`) without the `72ch` limit
- [x] New translation keys exist in both `internal/config/default.toml` and `web/packages/ui/src/utils/i18n.ts`
- [x] `just ui-gate`, `just lint test`, and `just e2e-test` pass (including new Playwright assertions and WCAG A/AA checks)
