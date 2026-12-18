# Project name: jokateko

- Use English in documentation, comments and code, regardless of the language of the instructions and the discussion.
- Use ASD-STE100 Simplified Technical English for about 80 % of all prose: docs, comments, commit messages and changelog entries.

Other documentation:
- README.md (CLI reference)
- Architecture and specifications are Jokateko strategies and glossary terms (`list_strategies`, `lookup_glossary`); start with the tier-1 `architecture` strategy

More resources:
- [Solid.js 2.0 documentation](https://docs.solidjs.com/llms.txt) and installed package docs (`web/packages/ui/node_modules/solid-js/CHEATSHEET.md`, `web/packages/ui/node_modules/solid-js/skills/`)
- [Valibot documentation](https://valibot.dev/llms.txt)

Remember to check SKILLS and local AI harness files (run `just ai-setup` after cloning to restore skills, generate custom agent and MCP files, and install Claude Code plugins) and inspect the active MCP server to see what tools are available and review their schemas.

## Workflow
*   Follow given task, document key details to Jokateko Tasks, or if suitable Strategies or Glossary. Check Jokateko MCP tools for Tasks, Strategies and Glossary. By default use Medium priority for Tasks, unless otherwise stated.
*   Do not make a git commit by yourself, everything must be validated by human.
*   When you are done, leave the task in the 'In Review' (`in_review`) column to wait for human check. Also build and install Jokateko with `just install` (installs to `INSTALL_DIR`, default `~/.local/bin`), so the MCP server picks up your changes.

## Main agent
The main session is the orchestrator. Claude Code and Antigravity use the same six custom agents (strategy `agent-team`). Their sources live in `.agents/agent-src/`; `just agents` generates the gitignored `.claude/agents/` and `.agents/agents/` directories. MCP servers live in `.agents/mcp-src.json`; `just mcp-sync` generates the gitignored `.mcp.json` and `.agents/mcp_config.json`. Do not edit generated files.

*   Only the main agent changes git state (commit, push, stash, reset, checkout, branch, tag), and only when the user asks. A hook (`.agents/hooks/git-guard.sh`) blocks these commands in Claude Code subagents; in Antigravity it asks the user.
*   Delegate:

    | Agent | Use for |
    |---|---|
    | `architect` | A change that crosses a boundary: MCP tool design, REST/SSE API, `.jokateko/` file format, config schema, or Go and Web UI together. It writes the plan into the task. |
    | `go-coder` | Go code in `cmd/`, `internal/`, `tests/chaos/`. |
    | `web-coder` | Web UI code in `web/`, with its `node:test` unit tests. |
    | `go-tester` | Go unit, table, property and fuzz tests (`*_test.go`, `testdata/`). |
    | `e2e-tester` | Playwright tests in `tests/e2e/` and UI exploration. |
    | `security-reviewer` | Supply chain (dependencies, skills, plugins, MCP config), build and release, runtime surface. |

*   One writing agent at a time for each part (Go, Web UI, Go tests, e2e tests, shared root files). Two writers in parallel only in different parts or with `isolation: worktree`. Do not edit a part while a writer works on it.
*   **Parallel Go + Web limit:** `web/embed.go` embeds `web/apps/embedded/dist/` unconditionally. While `web-coder` is editing `web/`, `go-coder` and `go-tester` must not run `just test`, `just build`, or tests for packages that directly or transitively import `web` (`internal/server`, `internal/csp`, `internal/exporter`, `internal/p2p`, `internal/proxy`, `tests/chaos`, `web`). Run targeted non-`web` Go package tests via `just go-test <pkg>`, and run full `just test` / `just build` after `web-coder` finishes and `just ui-build` succeeds.
*   Give each subagent: the Jokateko task id, the plan (task body or `architect` note), the user decisions that apply (subagents do not see this conversation or the memory) and the files that must not change.
*   Send blocker and major findings back to the same coder. There is no fixed number of rounds: you decide when to change the plan or ask the user.
*   Before the task goes to `in_review`: read the diff, run the gates of the changed parts, and update the task.
*   Use subagents to save context, and check their output.

## Feedback on how we work
When you find an anomaly or a thing that can be better in the way agents work on this project, tell it. Examples: a tool, skill, hook, MCP server or recipe that is missing, wrong or slow; a rule that is not clear or that conflicts with another; a doc that is out of date; a code pattern that causes repeated mistakes.

*   Give each point in two or three lines: what you saw, why it matters, and what to change. Give the evidence (file:line, command, output).
*   Report only what you saw in this work, not general advice.
*   Do not fix it on your own when it is outside the task. The main agent collects the points from the subagents and tells the user at the end of the task. A point that the user accepts becomes a Jokateko task.

## Gates
Prefer `just` for all build, test, lint, generate, and setup tasks. Always run `just` (or `just --list`) first to see the available recipes instead of running raw `go` or `pnpm` commands. If a repeated command has no recipe, add one to `justfile`.

| Part | Paths | Gate |
|---|---|---|
| Go | `cmd/**`, `internal/**`, `tests/chaos/**` | `just lint test` |
| Web UI | `web/**` | `just ui-gate` |
| E2E & Accessibility | `tests/e2e/**`, `playwright*.config.ts` | `just e2e-test` |
| Agents and config | `.agents/**`, `.claude/**`, `skills-lock.json`, `justfile` | `just lint` |

## 1. Project Overview
This project is a local, Markdown-driven Kanban and task management tool designed for both human developers and AI agents. It operates on a "Tasks-as-Code" and "Spec-First" methodology, where the repository files are the absolute source of truth. The architecture relies on a local backend that handles safe file writing and provides structured Model Context Protocol (MCP) interfaces to AI agents.

## 2. Strict Dependencies (No Exceptions)
Agents MUST NOT introduce any new libraries, frameworks, or dependencies without explicit human approval. The technology stack is locked to the following:
*   **Backend (Go):** Pure Go implementation. C-language dependencies (CGO) are strictly forbidden to ensure cross-platform compilation.
*   **Configuration:** TOML (`github.com/pelletier/go-toml/v2`).
*   **Database & File Watching:** `modernc.org/sqlite` (no CGO) + `sqlc`, and `fsnotify` for unidirectional file tracking.
*   **Markdown Parsing:** `yuin/goldmark`.
*   **AI / MCP Integration:** Official Model Context Protocol Go SDK (`modelcontextprotocol/go-sdk`).
*   **Frontend (JS):** Solid.js 2.0 (`solid-js`, `@solidjs/web`), `@lucide/solid` icons, and Valibot schema validation (`valibot`), organized as a pnpm workspace (`web/packages/ui`, `web/apps/embedded`, `web/apps/pwa`). The embedded daemon UI is compiled with `@solidjs/compiler` and bundled into a single self-contained HTML file using Node v26, pnpm, and `esbuild`. Styling uses native cascade-layered CSS (`web/packages/ui/src/styles/`).
*   **Communication:** Server-Sent Events (SSE) for Go-to-browser updates, and native `fetch()` in the browser.

## 3. Build Process and Platform Support
The software is distributed as an auditable, zero-dependency single executable across macOS, Linux, and Windows. 
1.  **Web UI (Node + pnpm):** The embedded frontend (HTML + inlined CSS + inlined JS) is compiled with `@solidjs/compiler` and bundled into a single self-contained `web/apps/embedded/dist/index.html` file using Node and `esbuild`.
2.  **Go Binary:** The Go compiler utilizes the `//go:embed` feature to bake the compiled web UI directly into the final backend executable.

## 4. Testing and Deterministic Validation
AI-generated code is subjected to deterministic automated feedback loops.
*   **Go Backend:** Write tests using the standard `testing` library. Run validations via `go test ./...`.
*   **Web UI (E2E):** The UI is validated using Playwright. Agents must utilize `data-testid` attributes in the DOM to ensure reliable targeting.
*   **Configuration:** TOML configuration files must be validated using the `parse` / `lint` command to ensure schema compliance.

## 5. Jokateko MCP & Mutation Guidelines (Crucial)
AI agents MUST NOT perform raw file edits, creations, or deletions directly inside the `.jokateko/` repository directory (such as `.jokateko/tasks/`, `.jokateko/milestones/`, `.jokateko/strategies/`, `.jokateko/glossary/`, or `.jokateko/decisions/`).

**Tool Discovery:** Always check with the active MCP server (or MCP environment tools list) to discover what tools are available and inspect their latest parameter schemas.

All operations on tasks, milestones, strategies, glossary terms, and decisions MUST be executed exclusively through the provided Jokateko Model Context Protocol (MCP) tools:
*   **Tasks:** `create_task`, `get_task`, `list_tasks`, `update_task_content`, `update_task_status`, `list_task_items`, `update_task_item`, `add_task_note`, `set_task_target`, `complete_task`, `delete_task`
*   **Dependencies:** `add_task_dependency`, `remove_task_dependency`
*   **Milestones:** `create_milestone`, `get_milestone`, `list_milestones`, `update_milestone`, `delete_milestone`
*   **Strategies:** `create_strategy`, `get_strategy`, `list_strategies`, `update_strategy`, `delete_strategy`
*   **Glossary:** `create_glossary_term`, `lookup_glossary`, `update_glossary_term`, `delete_glossary_term`
*   **Decisions & Unread Changes:** `ask_decision`, `list_decisions`, `get_decision`, `update_decision_status`, `delete_decision`, `get_unread_changes`, `acknowledge_changes`
*   **Discovery & Search:** `get_board_state`, `list_tags`, `search_tasks`, `search_milestones`, `search_strategies`, `search_glossary`, `search_decisions`, `search_all`

**Why:** The Jokateko backend guarantees atomic file persistence, cyclic dependency checks, automatic slugification, frontmatter validation, cache suppression, and Server-Sent Events (SSE) broadcasting to the live Web UI. Direct filesystem mutations bypass these safety mechanisms and will cause desynchronization or corrupt repository state.