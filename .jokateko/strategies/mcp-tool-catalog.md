+++
title = 'MCP tool catalog'
tier = 3
tags = ['api', 'backend']
summary = "Every Jokateko MCP tool, resource and prompt with the behaviour the JSON schemas don't tell you: guards, side effects, error conditions and what force really does."
+++

# MCP tool catalog

Parameter names, types and required fields come from the live schemas (`tools/list`), so they are not repeated here. This page lists the **behaviour** behind each tool, as implemented. All write tools go through `internal/service` (tagged with `service.OriginMCP` by MCP middleware so agent writes do not echo into the human change feed) and fail when `[mcp] allow_mutations = false`. The service applies the same guards to REST, so nothing written through a tool should fail `jokateko parse`.

## Ambient unread-change middleware

Every non-error `tools/call` response (except `get_unread_changes` and `acknowledge_changes`) runs through `originAndUnreadMiddleware` (`AddReceivingMiddleware`). When durable `answered` Decisions or unread human/external changes (`ui`/`fs`) exist, the middleware appends one compact `TextContent` notice (`[Jokateko Notice] ... Call get_unread_changes to inspect.`) while leaving `StructuredContent` completely untouched.

## Tasks

| Tool | Behaviour |
|---|---|
| `list_tasks` | Compact rows (no body). Filters: `status`, `milestone`, `tag`, `priority`. Sorted like the board columns |
| `get_task` | Full task including body, criteria counts, timestamps |
| `create_task` | ID `YYMMDD-slug`. `status` defaults to `[board] default_create_state`, and an unknown status → error. `priority` must be a configured `[[priorities]]` ID (default `medium`, or the first configured one). Tags are checked against `[tags] allowed` when `enforce_allowed = true`. `milestone` must exist. Attaching to an **archived** milestone needs `reopen_milestone: true`. Every `dependencies` entry must exist, may not be the task itself, and may not create a cycle |
| `update_task_content` | Partial update with the same guards as create, applied only to the fields that **change**. Changing `body` outside `[board] editable_states` is rejected unless the only difference is checkbox state |
| `update_task_status` | Any configured column **except `done`**: agents must use `complete_task` |
| `list_task_items` / `update_task_item` | 1-based index over every checklist item in the body, including items inside notes |
| `add_task_note` | Appends `### [YYYY-MM-DD HH:MM UTC]` under `## Notes` (kept before `## Completion Summary`). Allowed in every status |
| `set_task_target` | Sets or clears `target_at` (`YYYY-MM-DD`, `YYYY-MM-DDTHH:MM`, RFC 3339; empty string clears) |
| `add_task_dependency` / `remove_task_dependency` | Both tasks must exist. Self-dependencies and cycles (DFS over the whole graph) are rejected. Adding is idempotent |
| `complete_task` | Rejects when any criterion is unchecked, or when a dependency is not `done` (unless `ignore_dependencies`). Sets `status = "done"`, replaces `summary`, and writes `## Completion Summary` |
| `delete_task` | Rejected when other tasks or Decisions reference it. `force: true` removes the ID from dependent tasks and linked Decisions atomically first, then deletes the file |

## Milestones

| Tool | Behaviour |
|---|---|
| `list_milestones` | Progress per milestone. Archived ones (status `closed`, or every task `done`) are hidden unless `include_archived: true` |
| `get_milestone` | Full milestone plus assigned task IDs |
| `create_milestone` / `update_milestone` | ID `YYMMDD-slug` (creation date). `status` is `open` or `closed`. `target_date` is `YYYY-MM-DD`. Tags are checked as for tasks |
| `delete_milestone` | Rejected when tasks or Decisions reference it. `force: true` clears `milestone` on tasks and unlinks Decisions first, then deletes the file |

## Decisions

| Tool | Behaviour |
|---|---|
| `ask_decision` | Creates a `pending` Decision (`YYMMDD-slug`). Supports `selection_mode` (`none` \| `single` \| `multi`), structured `options` (each with `id?`, `label`, optional coexisting `recommended` and `current` flags, Markdown/`mermaid` description, and local `media`), question Markdown/`mermaid`, local question `media`, and cross-links (`tasks`, `milestones`, `strategies`, `glossary`, `decisions`). Every media attachment requires non-empty `alt`, validates magic-byte MIME and byte caps against the strict read allow list (default: project folder only; opt-in `allowed_source_dirs` / `allow_git_worktrees`), and rolls back any attached media if validation fails. Tool description includes `[media] agent_guidance` dynamically from config |
| `list_decisions` | Compact rows (no full question/answer). Filters: `status`, `task`, `milestone`, `strategy`, `glossary`, `decision`, `tag`, `priority` |
| `get_decision` | Full Decision including question, structured options (with `recommended`, `current`, and per-option media `available` flags), `selected_options`, answer comment, all linked entities, and reverse `linked_by_decisions`. Never fails when local media is missing (`available: false` + `alt` returned) |
| `update_decision_status` | Single agent status-transition tool: accepts `status = "resolved"` or `"dismissed"` with optional `note`. Rejects `"answered"` and `"pending"` from MCP |
| `delete_decision` | Rejected when other Decisions reference it unless `force: true`, which strips the link from referencing Decisions first and forgets unreferenced in-memory external media mappings |

## Human change feed

| Tool | Behaviour |
|---|---|
| `get_unread_changes` | Works even when `[mcp] allow_mutations = false`. Returns durable `answered_decisions` (all Decisions currently in `status = "answered"` across restarts) plus unread live `ui`/`fs` `changes` from the in-memory `change_log` (never echoing `mcp` writes). Supports `since_seq`, validated `consumer` (default `"default"`), `entity_type`, and `ack: true` (advances cursor to returned `latest_seq`) |
| `acknowledge_changes` | Works even when `[mcp] allow_mutations = false` (in-memory only, zero disk writes). Advances the read cursor for `consumer` (bounded at 128 cursors in memory) up to `up_to_seq` or latest |

## Strategies and glossary

| Tool | Behaviour |
|---|---|
| `list_strategies` | Title, tier, tags and summary only (progressive disclosure). Filter by `tier` and `tag` |
| `get_strategy` | Full Markdown body |
| `create_strategy` / `update_strategy` | ID is the slug of the title. `tier` must be a configured tier (default 1 if omitted). Tags are checked as for tasks |
| `delete_strategy` | Rejected when Decisions link to it unless `force: true` (unlinks Decisions atomically first) |
| `lookup_glossary` | Without `term`: whole glossary. With `term`: exact ID or case-insensitive title substring, falling back to FTS search |
| `create_glossary_term` / `update_glossary_term` | ID is the slug of the title. Tags are checked as for tasks. Duplicate titles are reported by `parse` (`GLS-003`) |
| `delete_glossary_term` | Rejected when Decisions link to it unless `force: true` (unlinks Decisions atomically first) |

## Discovery and search

| Tool | Behaviour |
|---|---|
| `get_board_state` | Project name, columns with counts, `handled_by` and `instructions` per column, plus `pending_decisions`, `answered_decisions`, and `unread_changes` counts |
| `list_tags` | Every tag in use with per-type counts (including `decision_count`), and whether the vocabulary is enforced |
| `search_tasks` · `search_milestones` · `search_strategies` · `search_glossary` · `search_decisions` · `search_all` | SQLite FTS5 over title, summary and body (including Decision question, answer, and options). Optional `tag` filter, `limit` default 20 |

## Resources

| URI | Content |
|---|---|
| `jokateko://board` | Board snapshot (columns + tasks) |
| `jokateko://strategies/tier1` | All tier-1 strategies, concatenated |
| `jokateko://strategies/tiers` | The configured tiers with titles and scopes |
| `jokateko://glossary` | The whole glossary |

## Prompt

`next_task`: picks the highest-priority task in `ready` whose dependencies are all `done`, and attaches the tier-1 strategy summaries.

## Errors

Service errors carry a kind (invalid input, not found, conflict). Tools return them as MCP tool errors with an actionable message. Agents should fix the input instead of retrying the same call.
