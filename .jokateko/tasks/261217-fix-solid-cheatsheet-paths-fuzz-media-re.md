+++
title = 'Fix Solid cheatsheet paths, fuzz-media recipe, and gentypes enum discovery'
status = 'done'
priority = 'medium'
milestone = '261216-decisions-pwa'
tags = ['backend', 'build', 'docs', 'testing']
summary = 'Updated Solid 2.0 cheatsheet paths in AGENTS.md and web-coder agent, added fuzz-media and split fuzz-markdown targets in justfile, and replaced hardcoded gentypes enum list with AST discovery.'
created_at = '2026-12-17T08:42:04Z'
changed_at = '2026-12-17T08:46:36Z'
+++

## Specification
Fix three accepted workflow improvements found during the `decisions` branch work:

1. **Fix stale Solid 2.0 cheatsheet path (`AGENTS.md`, `.agents/agent-src/web-coder.md`):**
   - Replace `web/node_modules/solid-js/CHEATSHEET.md` and `web/node_modules/solid-js/skills/` with `web/packages/ui/node_modules/solid-js/CHEATSHEET.md` and `web/packages/ui/node_modules/solid-js/skills/`.
   - Update `AGENTS.md` MCP tool list to include Decisions and Unread Changes tools.
   - Regenerate `.claude/agents/` and `.agents/agents/` via `just agents`.
2. **Add `fuzz-media` recipe to `justfile`:**
   - Update `fuzz-markdown` to run both `^FuzzParseTaskWithCriteria$` and `^FuzzParseDecision$` explicitly.
   - Add `fuzz-media` covering `^FuzzValidateID$` and `^FuzzDetectMIME$` in `internal/media`, and include `fuzz-media` in `fuzz-all`.
3. **Auto-derive exported string/int defined enum types in `cmd/gentypes`:**
   - Replace the hardcoded union list in `cmd/gentypes/main.go` with Go AST discovery of exported defined string/int types and their typed `const` declarations (with `//gentypes:open` on `model.Priority` so config-defined custom priorities remain `string`).
   - Update tests and golden file in `cmd/gentypes/`.

## Acceptance Criteria
- [x] All stale `web/node_modules/solid-js/` references are updated to `web/packages/ui/node_modules/solid-js/` and `just agents` is clean
- [x] `justfile` defines `fuzz-media` and runs it in `fuzz-all` (and `fuzz-markdown` runs each parser fuzz target)
- [x] `cmd/gentypes` derives exported string/int union types from the Go AST with passing unit/golden tests and `just generate`
- [x] `just check`, `just install`, and `jokateko parse` pass

## Completion Summary
- **Completed At:** 2026-12-17T08:46:36Z

### What Was Done
Updated AGENTS.md and .agents/agent-src/web-coder.md (and regenerated agents via just agents) to point to web/packages/ui/node_modules/solid-js/, updated justfile fuzz-markdown and added fuzz-media wired into fuzz-all, and rewrote cmd/gentypes enum emission to derive exported string/int defined types and const unions from Go AST with //gentypes:open on model.Priority plus unit and golden tests.

### Why / Rationale
Eliminates stale workspace paths, fixes multi-target Go fuzz invocations in justfile, and removes manual enum synchronization in cmd/gentypes when new model types are added.
