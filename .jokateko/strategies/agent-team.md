+++
title = 'Agent team'
tier = 2
tags = ['devops', 'testing', 'security']
summary = 'Six custom agents work for the main agent in Claude Code and Antigravity. One source per agent generates the files for both tools; a git guard hook keeps git state with the main agent; shared skills come from trusted vendors and are always the latest version after a human review.'
+++

## Roster

| Agent | Writes | Claude Code rights | Antigravity tools | Preloaded skills (Claude) |
|---|---|---|---|---|
| `architect` | nothing (plan into the Jokateko task through MCP) | all except Edit, Write, NotebookEdit, Agent | read_file, run_command, search_web | — |
| `go-coder` | `cmd/**`, `internal/**`, `tests/chaos/**` | all except Agent | read_file, write_file, edit_file, run_command | use-modern-go |
| `web-coder` | `web/**` (not `web/dist`, not `web/src/types/generated.ts`) | all except Agent | same as go-coder | valibot, modern-web-guidance |
| `go-tester` | `**/*_test.go`, `**/testdata/**` only | all except Agent, NotebookEdit | same as go-coder | use-modern-go, property-based-testing |
| `e2e-tester` | `tests/e2e/**`, `tests/lighthouse/**`, `playwright*.config.ts` only | all except Agent, NotebookEdit | same as go-coder | playwright-cli |
| `security-reviewer` | nothing (report) | all except Edit, Write, NotebookEdit, Agent | read_file, run_command, search_web | differential-review, sharp-edges, supply-chain-risk-auditor |

- All agents use `model: inherit` (the only value both tools accept).
- The write scope of testers is a prompt rule. A tool cannot limit paths.
- Antigravity finds the skills in `.agents/skills/` without a preload; each agent body names the skills to use.
- No agent starts other agents (Claude `Agent` tool is denied). The main agent orchestrates (AGENTS.md, "Main agent").

## One source, two generated files

- Source: `.agents/agent-src/<name>.md`, TOML frontmatter (`name`, `description`, `[claude]`, `[antigravity]`) between `+++` lines, and the shared body (system prompt).
- `just agents` (`cmd/genagents`) writes `.claude/agents/<name>.md` and `.agents/agents/<name>.md`. `just agents-check` (part of `just lint` and CI) fails on drift, on a generated file without a source, and on invalid values. Never edit the generated files.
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
- Claude Code (`.claude/settings.json`, matcher `Bash`): a git write (commit, push, reset, checkout, switch, restore, stash, rebase, merge, tag, branch changes, add, rm, ...) from a subagent (input has `agent_id`) is blocked with exit 2. The main agent is not blocked.
- Antigravity (`.agents/hooks.json`, matcher `run_command`): the hook input does not tell a subagent from the main agent, so a git write returns `"decision": "force_ask"` (always asks the user, also over allow rules). Other commands return `"decision": "allow"`; Antigravity treats a missing decision as deny. The hook command reads the workspace path from the payload, because Antigravity does not run hooks in the workspace directory.

## Skills, plugins and MCP

- Shared skills: `skills-lock.json` (lock v2, commit per skill), installed with the `skills` CLI into `.agents/skills/` (gitignored) and linked from `.claude/skills/` (committed). `just skills` restores, `just skill-add <repo> <skill>` adds for both tools.
- Trust rule: a skill or plugin comes from the vendor of the technology, Anthropic, Google, Microsoft, JetBrains or Trail of Bits. Read a new skill before agents use it; skills run with full agent permissions.
- Claude Code plugin `gopls-lsp` at project scope (`just claude-plugins`). Claude plugins do not load in Antigravity; Antigravity gets gopls through the `Go` MCP server.
- MCP: `.mcp.json` is the source; `just mcp-sync` generates `.agents/mcp_config.json` (no `type`, `url` becomes `serverUrl`). Do not use `${VAR}`: Antigravity does not expand it. `just mcp-check` is part of `just lint`.

## Update policy (always latest, with review)

- The maintainer runs `just update-agents` (skills, Claude plugins, Antigravity CLI) and reviews the diff of `skills-lock.json`, `.agents/` and `.claude/` before the commit.
- The devcontainer (`postCreateCommand`) and CI only restore (`just skills claude-plugins`), so that no unreviewed text reaches the agents.
- The Claude `-y` flag does not work when Claude runs the command, so a human or CI runs the plugin recipes.

## Known limits

- The devcontainer has no `npx`, `uv` or Python: `modern-web-guidance` runs with `bunx`; the `supply-chain-risk-auditor` scripts cannot run (the reviewer uses the skill as a checklist).
- Antigravity (agy 1.5.21) in the devcontainer: a custom agent's `run_command` sometimes fails with `fork/exec .../agy: operation not permitted`. It is flaky, more frequent when MCP servers are configured, and the same agent file works in a clean workspace. The main Antigravity agent is not affected. In headless mode (`agy -p`) the main agent does not wait for subagent results; test an agent with `agy --agent <name> -p`.
