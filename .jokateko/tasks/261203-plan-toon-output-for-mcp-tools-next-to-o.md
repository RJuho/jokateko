+++
title = 'Plan TOON output for MCP tools, next to or instead of JSON'
status = 'done'
priority = 'low'
tags = ['refactor']
summary = 'Research showed that TOON gives no clear token gain for Jokateko MCP output (already compact JSON; task data is not flat), so the decision is to keep JSON and not add TOON for now.'
created_at = '2026-12-03T07:51:25Z'
changed_at = '2026-12-03T08:14:15Z'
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
- [x] Options (a)–(d) compared, with the code and test changes for each. (Compared from the research; option (a) chosen.)
- [x] `toon-go` compared with an own encoder (spec coverage, size, maintenance, supply chain). (From the research; no dependency added.)
- [x] Recommendation in the task, and the human has decided (incl. the dependency approval if needed).
- [x] Follow-up implementation tasks created for the decision. (None needed: no change.)

Dropped by the decision of 2026-12-03 (not done):
- ~~Token counts for JSON and TOON for at least five tools, with the method.~~
- ~~Client behaviour for text `content` and `structuredContent` checked in Claude Code and Antigravity.~~

## Notes

### [2026-12-03 08:07 UTC]

Research done 2026-12-03 with a deep-research workflow (5 search angles, 25 claims, 3-vote adversarial check: 22 confirmed, 3 refuted) and a second web search with Antigravity (`agy`).

Result: keep JSON as the default; do not add toon-go now.
- TOON saves about 35 % against compact JSON only for flat, uniform arrays. For nested or non-uniform data it is 5–20 % larger.
- The go-sdk already writes compact JSON (`json.Marshal`) into `structuredContent` and the text block, so the "pretty JSON to TOON" saving does not apply. Only `internal/mcp/resources.go:55` uses indented JSON.
- Apify added TOON to a production MCP server and removed it (no consistent gain with Claude Haiku 4.5). The arXiv 2605.29676 agent benchmark: −2 % to −18 % tokens, about −9 pp accuracy (open models only).
- The spec is a Working Draft with three breaking majors since Nov 2025.
- No independent reports of TOON in Claude Code, Antigravity, Gemini CLI, Cursor or Codex.

Proposed order if token use becomes a problem: (1) measure real outputs with the Claude and Gemini token counters; (2) test which content each client gives the model; (3) field pruning, a concise/detailed parameter, pagination, compact board resource; (4) only then, maybe a table form in the text block of flat list tools, with `structuredContent` kept as JSON.

Main sources: https://aaif.io/blog/we-added-toon-to-our-mcp-server-then-removed-it , https://arxiv.org/html/2605.29676 , https://github.com/toon-format/spec/blob/main/CHANGELOG.md , https://anthropic.com/engineering/writing-tools-for-agents

### [2026-12-03] Decision

The human decided: we do not add TOON for now. MCP tool output stays JSON. No new dependency.

## Completion Summary
- **Completed At:** 2026-12-03T08:14:15Z

### What Was Done
Made a deep-research study (workflow with adversarial claim check, plus an Antigravity search) on TOON and other compact formats for MCP tool output. Read the go-sdk v1.9.0 code: typed handlers already get compact JSON in structuredContent and in the text block. Wrote the findings, the options and a staged proposal into the task notes. No code changes.

### Why / Rationale
TOON is smaller than compact JSON only for flat, uniform arrays; for nested or non-uniform records it is larger. The one production MCP report (Apify) removed TOON after no consistent agent gain, and an agentic benchmark showed an accuracy loss. The spec is still a Working Draft with frequent breaking changes, and toon-go would be a new dependency. Content-level steps (field pruning, verbosity levels, pagination) give larger gains with less risk if token use becomes a problem.
