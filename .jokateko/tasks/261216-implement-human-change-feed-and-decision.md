+++
title = 'Implement human change feed and Decisions MCP tools'
status = 'done'
priority = 'high'
milestone = '261216-decisions-pwa'
tags = ['api', 'backend', 'feature']
summary = 'Implemented UI/FS/MCP origin attribution, bounded in-memory human change feed, ambient MCP unread middleware, and Decisions MCP tools with config-driven media guidance.'
dependencies = ['261216-implement-decisions-format-entity-links']
created_at = '2026-12-16T16:41:07Z'
changed_at = '2026-12-17T08:42:41Z'
+++

## Specification
Add human/external change attribution, an in-memory unread change feed (`change_log` + `change_cursors`), ambient 1-line MCP unread notices via `go-sdk` `AddReceivingMiddleware`, and the Decisions + Unread Changes MCP tools.

### 1. Actor/Origin attribution & in-memory Change Feed (`internal/service/origin.go`, `internal/store/changes.go`)
- Add `Origin` (`OriginUI`, `OriginMCP`, `OriginFS`) carried via `context.Context` (`WithOrigin` / `OriginFromContext`).
- REST API handlers tag `OriginUI`; MCP handlers tag `OriginMCP`; live `watcher.StartPipeline` events (strictly after initial `ProcessAll` completes) record `OriginFS`.
- Add in-memory SQLite tables `change_log(seq, occurred_at, source, event, entity_type, entity_id, title, summary)` (bounded ring buffer, e.g. latest 500 entries) and `change_cursors(consumer, last_seq)` — zero Git/disk writes, works even when `[mcp] allow_mutations = false`.
- Record only `ui` and `fs` changes across all entities (decisions, tasks, milestones, strategies, glossary); never echo back `mcp` mutations.

### 2. Decisions MCP tools (`internal/mcp/tools_decision.go`)
- `ask_decision`: creates a `pending` decision with `title`, `summary`, `question`, optional `mermaid`, optional local `media` (`[{ path, alt, play_type? }]`, `alt` required, verified via `internal/media.AttachLocalFile` against the strict allow list), `selection_mode` (`single` | `multi` | `none`), structured `options` (`[{ id?, label, recommended?, current?, description?, mermaid?, media?: [{ path, alt, play_type? }] }]`), `tasks`, `milestones`, `strategies`, `glossary`, `decisions`, `priority`, `tags`, `asked_by`.
- `list_decisions`: compact list with filters (`status`, `task`, `milestone`, `strategy`, `glossary`, `decision`, `tag`, `priority`).
- `get_decision`: returns full question, options (including `recommended`, `current`, and per-option media descriptors with `available`), `selection_mode`, `selected_options`, answer comment, linked entities, `linked_by_decisions`, and `question_media` descriptors. Never fails when local media is missing.
- `update_decision_status`: single status-transition tool for agents (`status`: `"resolved"` | `"dismissed"`, optional `note`; rejects `"answered"` from MCP).
- `delete_decision`: deletes a decision file (supports `force: true` to unlink references).

### 3. Unread Changes MCP tools & Ambient Middleware (`internal/mcp/tools_changes.go`, `middleware.go`)
- `get_unread_changes`: returns durable `answered_decisions` (all Decisions currently in `status == "answered"`), unread `changes` (`ui`/`fs` change log entries), `latest_seq`, and `unread_count`. Supports `since_seq`, `consumer` (default `"default"`), `entity_type`, and optional `ack: true`.
- `acknowledge_changes`: advances the in-memory watermark (`up_to_seq`, optional `consumer`) without disk writes.
- Ambient middleware (`s.mcpServer.AddReceivingMiddleware`): on any successful `tools/call` (except `get_unread_changes` and `acknowledge_changes`), if unread human changes or unconsumed `answered` decisions exist, append one compact `mcp.TextContent` notice pointing to `get_unread_changes` while leaving `StructuredContent` completely untouched.

### 4. Discovery, Search, and Config-Driven Media Guidance (`tools_board.go`, `tools_search.go`, `tools_tag.go`, `mcp.go`)
- Add `pending_decisions`, `answered_decisions`, and `unread_changes` counts to `get_board_state`.
- Add `search_decisions`; include `'decision'` in `search_all` and `list_tags`.
- Dynamically append `cfg.Media.AgentGuidance` to MCP server `Instructions` (and `ask_decision` guidance) when non-empty — zero hardcoded media guidance in Go code.
- Update `default.toml` `[mcp] instructions` with concise guidance on `ask_decision`, `update_decision_status`, and `get_unread_changes`.

## Acceptance Criteria
- [x] `ask_decision`, `list_decisions`, `get_decision`, `update_decision_status`, `delete_decision`, and `search_decisions` work end-to-end with strict allow-list media checks
- [x] `get_unread_changes` and `acknowledge_changes` track UI/FS changes across all entities and durable `answered` decisions without echoing MCP writes or dirtying Git
- [x] Ambient MCP middleware appends a 1-line unread notice on other tool calls without modifying `StructuredContent`
- [x] `get_board_state`, `search_all`, `list_tags`, and config-driven `[media] agent_guidance` work as specified
- [x] `just lint test` passes with MCP unit and integration tests

## Completion Summary
- **Completed At:** 2026-12-17T08:42:41Z

### What Was Done
Added internal/service/origin.go, bounded in-memory change_log and change_cursors tables in internal/store/changes.go, ambient originAndUnreadMiddleware in internal/mcp/middleware.go, Decisions and unread-change MCP tools (ask_decision, list_decisions, get_decision, update_decision_status, delete_decision, search_decisions, get_unread_changes, acknowledge_changes), board state counts, and dynamic [media] agent_guidance in commit d10b119.

### Why / Rationale
Lets AI agents ask structured Decisions and reliably detect human answers and edits without polling blindly or writing read-receipts into Git.
