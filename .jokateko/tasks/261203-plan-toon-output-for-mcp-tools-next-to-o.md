+++
title = 'Plan TOON output for MCP tools, next to or instead of JSON'
status = 'backlog'
priority = 'low'
tags = ['refactor']
summary = 'Find out if the MCP tools can return their results as TOON (Token-Oriented Object Notation, https://github.com/toon-format) to use fewer LLM tokens, as an option next to JSON or as a replacement.'
created_at = '2026-12-03T07:51:25Z'
changed_at = '2026-12-03T07:51:25Z'
+++

## Context
The MCP tools use typed output with the Go SDK (`mcp.AddTool` with handlers that return `(*mcp.CallToolResult, Out, error)`, for example `internal/mcp/tools_search.go`). The SDK writes the output struct as `structuredContent` and as JSON text in `content`. The board resource writes indented JSON (`internal/mcp/resources.go:55`).

TOON (Token-Oriented Object Notation) is a compact, human-readable encoding of the JSON data model for LLM prompts. It is good for uniform arrays of objects (one header line, then one row per item), such as task lists and search results.
- Specification: https://github.com/toon-format/spec
- Reference SDK and benchmarks (TypeScript): https://github.com/toon-format/toon
- Go: https://github.com/toon-format/toon-go (community-driven, MIT, last push 2026-10).

Limits:
- No new dependencies without human approval, pure Go only (AGENTS.md section 2). `toon-go` is a new dependency; an own encoder in `internal/` from the specification is the other option.
- MCP clients read `structuredContent` as JSON against the `outputSchema`. TOON can only go into the text `content`; `structuredContent` stays JSON.

## Plan scope
1. Measure: token count of JSON and TOON for typical results (`list_tasks`, `search_*`, `get_board_state`, `get_task`, `list_task_items`) on this repo's board. Use the benchmark method of the TOON repo.
2. Options:
   - (a) JSON only (no change).
   - (b) TOON in the text `content`, JSON in `structuredContent` (needs custom `CallToolResult` content in each handler or one wrapper).
   - (c) A setting, for example `[mcp] output = "json" | "toon"` in `config.toml`, or a tool argument `format`.
   - (d) TOON only for list and search tools, where the gain is largest.
3. Check client behaviour: does Claude Code (and Antigravity) show the text `content` or the `structuredContent` to the model when both are present? The gain is zero if the client gives the model the JSON.
4. Dependency: review `toon-go` (spec version coverage, tests, maintenance, supply chain) against an own encoder (size of the encode-only part of the spec; no decoder needed).
5. Effect on the MCP tool design and its tests (golden output, fuzz tests in `internal/mcp`), on the strategy for MCP, and on the docs.
6. Write the result and a recommendation into this task; the human decides. Use the `architect` agent for the design and `security-reviewer` for the dependency review.

## Acceptance criteria
- [ ] Token counts for JSON and TOON for at least five tools, with the method.
- [ ] Client behaviour for text `content` and `structuredContent` checked in Claude Code and Antigravity.
- [ ] Options (a)–(d) compared, with the code and test changes for each.
- [ ] `toon-go` compared with an own encoder (spec coverage, size, maintenance, supply chain).
- [ ] Recommendation in the task, and the human has decided (incl. the dependency approval if needed).
- [ ] Follow-up implementation tasks created for the decision.
