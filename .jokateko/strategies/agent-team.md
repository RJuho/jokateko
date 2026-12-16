+++
title = 'Agent team'
tier = 2
tags = ['devops', 'security', 'testing']
summary = 'Six custom agents work for the main agent in Claude Code and Antigravity. Single committed sources (.agents/agent-src/, .agents/mcp-src.json, skills-lock.json) generate gitignored harness files for both tools; a committed git guard hook keeps git state with the main agent; shared skills come from trusted vendors and stay at the latest version after human review.'
+++

## Roster

| Agent | Writes | Claude Code rights | Antigravity tools | Preloaded skills (Claude) |
|---|---|---|---|---|
| `architect` | nothing (plan into the Jokateko task through MCP) | all except Edit, Write, NotebookEdit, Agent | read_file, run_command, search_web | — |
| `go-coder` | `cmd/**`, `internal/**`, `tests/chaos/**` | all except Agent | read_file, write_file, edit_file, run_command | use-modern-go |
| `web-coder` | `web/**` (not `web/embed.go`, `web/embed_test.go`, `web/apps/*/dist`, `web/packages/ui/src/types/generated.ts`) | all except Agent | same as go-coder | solid-2.0, reactivity-diagnostics, valibot, modern-web-guidance |
| `go-tester` | `**/*_test.go`, `**/testdata/**` only | all except Agent, NotebookEdit | same as go-coder | use-modern-go, property-based-testing |
| `e2e-tester` | `tests/e2e/**`, `playwright*.config.ts` only | all except Agent, NotebookEdit | same as go-coder | playwright-cli |
| `security-reviewer` | nothing (report) | all except Edit, Write, NotebookEdit, Agent | read_file, run_command, search_web | differential-review, sharp-edges, supply-chain-risk-auditor |

- All agents use `model: inherit` (the only value both tools accept).
- The write scope of testers is a prompt rule. A tool cannot limit paths.
- Antigravity finds the skills in `.agents/skills/` without a preload; each agent body names the skills to use.
- No agent starts other agents (Claude `Agent` tool is denied). The main agent orchestrates (AGENTS.md, "Main agent").

## One source, two generated outputs (gitignored)

- **Custom agents:** Source is `.agents/agent-src/<name>.md`, TOML frontmatter (`name`, `description`, `[claude]`, `[antigravity]`) between `+++` lines, and the shared body (system prompt).
- `just agents` (`cmd/genagents`) writes `.claude/agents/<name>.md` and `.agents/agents/<name>.md`. Both output directories are **gitignored**; only `.agents/agent-src/` is tracked in Git.
- `just agents-check` (`cmd/genagents -check`, part of `just lint` and CI) validates all sources against `skills-lock.json` and renders both targets in memory. If an output directory exists on disk, it also checks for missing, out-of-date, or stale generated files; in a fresh CI clone where generated directories do not exist, source validation passes cleanly. Use `-strict` to require both output directories on disk. Never edit generated files.
- Reason (tested 2026-12-01, Claude Code 2.1.333, agy 1.5.21): one shared or symlinked file cannot serve both tools.

| Frontmatter item | Claude Code | Antigravity |
|---|---|---|
| Claude model (`sonnet`) | OK | file silently dropped |
| Antigravity model (`flash`, `pro`) | agent fails at start (HTTP 404) | OK |
| no `tools` key | all tools | read-only base set |
| `tools` as a comma string | OK | file silently dropped |
| unknown tool name | dropped without a warning | agent fails: `tool "X" not found in registry` |
| `hooks` | OK | file silently dropped |
| `disallowedTools`, `permissionMode`, `memory`, `isolation` | OK | ignored |

## Git guard

- `.agents/hooks/git-guard.sh` (bash + jq) is a PreToolUse hook for both tools. Tests: `just test-hooks`.
- Both hook registrations stay committed so `git-guard` is active immediately after `git clone`:
  - Claude Code (`.claude/settings.json`, matcher `Bash`): a git write (commit, push, reset, checkout, switch, restore, stash, rebase, merge, tag, branch changes, add, rm, ...) from a subagent (input has `agent_id`) is blocked with exit 2. The main agent is not blocked.
  - Antigravity (`.agents/hooks.json`, matcher `run_command`): the hook input does not tell a subagent from the main agent, so a git write returns `"decision": "force_ask"` (always asks the user, also over allow rules). Other commands return `"decision": "allow"`; Antigravity treats a missing decision as deny. The hook command reads the workspace path from the payload, because Antigravity does not run hooks in the workspace directory.

## Skills, plugins and MCP

- **Shared external skills:** `skills-lock.json` (lock v2, commit per skill) is the single source of truth for GitHub-hosted skills (`solid-2.0`, `reactivity-diagnostics`, `valibot`, `modern-web-guidance`, etc.). Loaded external skills are gitignored like dependencies: `just skills` restores `.agents/skills/` via `pnpm dlx skills@latest experimental_install`, also links pnpm-approved package-bundled skills from `web/.agents/skills/` (such as `solid-2.0-cheatsheet` shipped by `solid-js`, approved in `web/pnpm-workspace.yaml`), and creates/prunes the `.claude/skills/<name> -> ../../.agents/skills/<name>` symlinks (both directories and `web/.agents/` are gitignored). `just skill-add <repo> <skill>` adds a skill for both tools. If the project ever authors its own repo-owned skill, commit that skill in Git (symlinked when both tools share the same format, or generated if formats diverge).
- **Trust rule:** a skill or plugin comes from the vendor of the technology, Anthropic, Google, Microsoft, JetBrains or Trail of Bits. Read a new skill before agents use it; skills run with full agent permissions.
- **Claude Code plugins:** Declared once in `.claude/settings.json` (`enabledPlugins`, currently `gopls-lsp@claude-plugins-official`). `just claude-plugins` reads the enabled plugins from `.claude/settings.json` and installs them at project scope. Antigravity plugins do not support native LSP; Antigravity gets gopls through the `Go` MCP server (`gopls mcp`).
- **MCP:** `.agents/mcp-src.json` is the single committed source of truth. `just mcp-sync` (`cmd/genmcp`) generates the gitignored `.mcp.json` (Claude Code) and `.agents/mcp_config.json` (Antigravity: omits `type` and `headersHelper`, maps `url` to `serverUrl`). Optional per-server `"targets": ["claude", "antigravity"]` restricts a server to one tool (for example, `Go` targets `["antigravity"]` because Claude Code uses `gopls-lsp`). Do not use `${VAR}` in servers targeting Antigravity: Antigravity does not expand it. `just mcp-check` (`cmd/genmcp -check`, part of `just lint`) validates `.agents/mcp-src.json` and checks any existing generated files on disk (`-strict` requires both files).

## Setup and update policy (always latest, with review)

- `just ai-setup` runs `skills`, `agents`, `mcp-sync`, and `claude-plugins`. The devcontainer `postCreateCommand` runs `just ai-setup`, so no unreviewed text reaches the agents.
- `just install-claude` runs `skills`, `agents`, `mcp-sync`, and `claude-plugins` after installing Claude Code. `just install-antigravity` runs `skills`, `agents`, and `mcp-sync` after installing `agy`.
- The maintainer runs `just update-agents` (skills, Claude plugins, Antigravity CLI, then `agents` and `mcp-sync`) and reviews the diff of `skills-lock.json`, `.agents/` and `.claude/` before the commit.
- The Claude `-y` flag does not work when Claude runs the command, so a human or CI runs the plugin recipes.

## Known limits

- The devcontainer ships Node 26, `pnpm`, Python 3, and `uv`: `modern-web-guidance` runs with `pnpm dlx`, and `supply-chain-risk-auditor` runs with `uv run`.
- Antigravity (agy 1.5.21) in the devcontainer: a custom agent's `run_command` sometimes fails with `fork/exec .../agy: operation not permitted`. It is flaky, more frequent when MCP servers are configured, and the same agent file works in a clean workspace. The main Antigravity agent is not affected. In headless mode (`agy -p`) the main agent does not wait for subagent results; test an agent with `agy --agent <name> -p`.
