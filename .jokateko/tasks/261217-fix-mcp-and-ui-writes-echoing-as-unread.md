+++
title = 'Fix MCP and UI writes echoing as unread fs changes in change_log'
status = 'done'
priority = 'high'
milestone = '261216-decisions-pwa'
tags = ['backend', 'bug', 'mcp']
summary = 'Fixed watcher suppression cache misses so MCP and UI self-writes no longer echo back through fsnotify as duplicate source="fs" unread human changes.'
created_at = '2026-12-17T09:26:16Z'
changed_at = '2026-12-18T07:03:33Z'
+++

## Problem
MCP write calls (`create_strategy`, `create_task`, and potentially other writes via `jokateko mcp` proxy) can echo back through `internal/watcher` (`fsnotify`) ~1 second later as `source: "fs"` unread human changes in `change_log`.

### Observed Evidence (Dogfooding 2026-12-17)
- Created two strategies (`p2p-authentication-and-credential-rotati`, `pwa-automatic-updates-and-reload-policy`) and one task (`261217-add-interactive-keyboard-actions-to-joka`) through Jokateko MCP (`OriginMCP`).
- Immediately afterward, `get_unread_changes` returned all three as `source: "fs"` (`seq 1..3`), triggering noisy `[Jokateko Notice]` unread-change notices on every subsequent MCP tool call (burning extra agent tokens and `get_unread_changes` round-trips).
- Similarly, answering a Decision via UI (`OriginUI`) emitted both `decision.answered` (`source: "ui"`) and a duplicate `decision.updated` (`source: "fs"`) ~1 second later (`seq 5/6`, `seq 8/9`, `seq 10/11`).

## Specification
Investigate and fix why self-writes from `internal/service` (`internal/writer` suppression cache) leak through `internal/watcher` into `change_log`:
1. Inspect `internal/writer` suppression cache keys, TTL, path canonicalization (e.g., symlinks / `filepath.Clean` / `EvalSymlinks`), content comparison (trailing newlines / atomic temp rename timing), and multi-event `fsnotify` bursts on container/virtiofs filesystems.
2. Inspect `internal/watcher` debounce + suppression lookup (`ShouldSuppress` / `Consume` — verify whether a single write that triggers multiple `fsnotify` events like `CREATE` + `CHMOD` + `WRITE` consumes the suppression entry on the first event and lets the second event through as `OriginFS`!).
3. Ensure both `OriginMCP` writes and `OriginUI` writes never generate duplicate `source: "fs"` entries in `change_log` while preserving detection of genuine external edits made with different content within the suppression TTL (content-based echo prevention invariant).
4. Add regression tests covering rapid multi-event bursts after atomic writes (`create_task`, `create_strategy`, `answer_decision`) so suppressed self-writes never record `OriginFS` changes.

## Acceptance Criteria
- [x] Root cause identified and documented in task notes
- [x] `create_task`, `create_strategy`, `update_task_*`, and `answer_decision` writes do not produce duplicate `source: "fs"` entries in `change_log` or false `[Jokateko Notice]` banners
- [x] Genuine external edits with different content within the suppression TTL are still ingested and recorded as `source: "fs"`
- [x] Go unit/integration regression tests pass (`just lint test`) and chaos test passes (`just chaos-test`)

## Notes

### [2026-12-17 09:52 UTC]

Root cause: `SuppressionCache.ShouldSuppressWrite` and `ShouldSuppressDelete` in `internal/writer/suppress.go` deleted cache entries on the first matching `fsnotify` event, so any follow-up event for the same unchanged bytes (common after atomic rename + `syncDir` on container/virtiofs filesystems) fell through as a fake `OriginFS` human edit. Also normalized cache paths with `filepath.Clean` and aligned standalone proxy TTL (`internal/proxy/proxy.go`) from 1 s to 3 s.
Fix: Keep matching-hash write entries and delete entries until TTL expires; delete stale write entries immediately when a different content hash arrives so genuine external edits (and reverts) are ingested as `OriginFS`.
Verified with `just lint test` and `just chaos-test`.

## Completion Summary
- **Completed At:** 2026-12-18T07:03:33Z

### What Was Done
Normalized paths with filepath.Clean in internal/writer/suppress.go, retained matching-hash write and delete suppression entries until their TTL expires while invalidating immediately on hash mismatch, aligned internal/proxy suppression TTL to 3 seconds, and added unit and proxy tests covering multi-event bursts and rapid external edits.

### Why / Rationale
Container and virtiofs filesystems emit multiple fsnotify events for a single atomic write; popping suppression entries on the first event caused false unread human-change notices that wasted agent tokens.
