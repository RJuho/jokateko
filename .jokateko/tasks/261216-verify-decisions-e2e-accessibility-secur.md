+++
title = 'Verify Decisions E2E, accessibility, security, and update docs'
status = 'done'
priority = 'high'
milestone = '261216-decisions-pwa'
tags = ['docs', 'e2e', 'security', 'testing']
summary = 'Verified Decisions E2E and WCAG 2.0/2.1 A/AA accessibility (89/89 Playwright tests), passed full-branch security review (0 Blocker/Major/Minor), updated architecture strategies and README, and installed binary.'
dependencies = ['261216-add-decisions-support-to-static-html-exp', '261216-implement-decisions-web-ui-media-viewer', '261216-implement-human-change-feed-and-decision']
created_at = '2026-12-16T16:41:24Z'
changed_at = '2026-12-17T08:42:54Z'
+++

## Specification
Complete end-to-end Playwright testing, `@axe-core/playwright` WCAG 2.0/2.1 A/AA accessibility checks, security audit, and Jokateko architecture strategy updates for the `decisions` branch.

### 1. Playwright E2E tests (`tests/e2e/decisions.spec.ts`)
- MCP `ask_decision` with Markdown text, Mermaid diagram, local WebP image in question body, and single/multi-select `options` carrying coexisting `recommended` + `current` badges, Markdown + Mermaid + WebP image + minimal valid H.264/WebM video (`play_type: "autoplay-loop"` and `"normal"`), linked to a Task, Strategy, and Glossary term, plus a follow-up Decision linked via `decisions: [<original-id>]`.
- Verify live SSE pending badge, cross-links in Task Detail Modal, Strategies View, and Glossary View, and forward/reverse navigation between linked Decisions.
- Verify question & option Mermaid diagrams render, image opens in `<dialog>` lightbox, video plays with HTTP `206 Partial Content` Range response from `GET /api/media/{id}`, and `POST /api/media` does not exist (404/405).
- Human selects option(s) (verifying single vs multi selection) and submits Markdown + Mermaid comment; verify next MCP call receives the 1-line ambient unread notice without breaking `StructuredContent`.
- Call MCP `get_unread_changes` (verify answered decision + human task note appear), `get_decision`, `update_decision_status(status: "resolved")`, and `acknowledge_changes` (verify notice clears).
- Missing-media test: remove a local media file and reload — verify clean `alt`-text fallback card and `jokateko parse` passes under default `missing_media_severity = "ignore"`.
- Static export test (`--mermaidjs=none`): verify Decisions render read-only with zero embedded media (`alt`-text cards), raw Mermaid code blocks, and hidden composer.

### 2. Accessibility (`tests/e2e/accessibility.spec.ts`)
- Extend `@axe-core/playwright` WCAG 2.0/2.1 A/AA checks to Decisions view, Decision detail/composer, and image lightbox across `winter`, `sunset`, and `black` themes.

### 3. Security Audit & Documentation
- Run `security-reviewer` across the full `decisions` branch diff (allow list containment, symlink rejection, magic-byte sniffing, SVG/HTML rejection, unreferenced-file probing guard on `GET /api/media/{id}`, CSP `media-src`/`img-src`, non-PWA embedded dist invariant).
- Update Jokateko strategies (`workspace-and-entity-file-format`, `rest-api-and-sse`, `mcp-tool-catalog`, `validation-rules-and-parse-output`, `go-packages-and-data-flow`, `web-ui-architecture`, `ui-translations-are-a-keyvalue-map`) and `README.md`.
- Run `just check`, `just e2e-test`, `jokateko parse`, and `just install`.

## Acceptance Criteria
- [x] `tests/e2e/decisions.spec.ts` passes all live, HTTP 206 Range, unread MCP, missing-media, and static export scenarios
- [x] `tests/e2e/accessibility.spec.ts` passes WCAG 2.0/2.1 A/AA checks on Decisions views across all three themes
- [x] `security-reviewer` reports zero blocker or major findings
- [x] All affected Jokateko strategies and `README.md` are updated and `jokateko parse` exits 0
- [x] `just check`, `just e2e-test`, and `just install` succeed

## Completion Summary
- **Completed At:** 2026-12-17T08:42:54Z

### What Was Done
Added tests/e2e/decisions.spec.ts and 9 new WCAG 2.0/2.1 A/AA tests across winter/sunset/black themes in tests/e2e/accessibility.spec.ts, fixed async native <dialog> close navigation and live SSE reverse-link derivation, hardened change_cursors bounds, ask_decision rollback, service/DEC-009 media checks, and Decision section/Mermaid fence guards, and updated 6 architecture strategies and README.md in commit 6550377.

### Why / Rationale
Validates the complete Decisions and read-only media stack end to end against real Playwright browsers, axe-core, and security audit before advancing to Phase 3.
