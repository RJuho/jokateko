+++
title = 'Custom agents for Claude Code and Antigravity'
status = 'done'
priority = 'medium'
tags = ['devops', 'refactor']
summary = 'Six custom agents (architect, go-coder, web-coder, go-tester, e2e-tester, security-reviewer) are generated for Claude Code and Antigravity from one source each, with a git guard hook, new shared skills, the gopls-lsp plugin and `just` recipes for all agent tooling.'
dependencies = ['261201-replace-makefile-with-justfile']
created_at = '2026-12-01T16:26:31Z'
changed_at = '2026-12-03T07:48:46Z'
+++

## Specification
Decisions (maintainer, 2026-12-01):
- Six agents: `web-coder`, `go-coder`, `architect` (includes MCP tool design), `go-tester`, `e2e-tester`, `security-reviewer`. Model `inherit` in both tools.
- Testers write tests only (test files), never product code. `architect` and `security-reviewer` do not edit files.
- One source per agent in `.agents/agent-src/<name>.md` (TOML frontmatter). `cmd/genagents` writes `.claude/agents/<name>.md` and `.agents/agents/<name>.md`. Reason: one symlinked file cannot serve both tools (see the notes).
- Git guard hook for both tools: Claude blocks git writes in subagents; Antigravity asks the user (its hook input has no subagent field).
- New shared skills: `modern-web-guidance`, Trail of Bits `differential-review`, `sharp-edges`, `property-based-testing`, `supply-chain-risk-auditor`. Claude plugin `gopls-lsp`. Always-latest policy: `skills@latest`, update recipes, the human reviews the diff.
- AGENTS.md gets a "Main agent" section (orchestrator rules), "Feedback on how we work" and a gates table.

## Acceptance Criteria
- [x] `cmd/genagents` with tests; `just agents` and `just agents-check` (drift and validation)
- [x] Six agent sources and their generated files for both tools
- [x] Git guard hook script with tests, wired for Claude and Antigravity
- [x] Recipes: skills, skills-update, skill-add, claude-plugins, claude-plugins-update, antigravity-update, update-agents, install-claude, install-antigravity, mcp-sync, mcp-check, test-hooks; `lint` runs the checks; CI runs `just lint`
- [x] New skills installed through `just skill-add`; `gopls-lsp` enabled at project scope
- [x] AGENTS.md main agent, feedback and gates sections; strategy `agent-team`
- [x] Claude lists the six agents with the correct tools; Antigravity lists the six agents and runs one
- [x] `just lint test` pass; CONTRIBUTING and CHANGELOG updated; `just install` done

## Notes

### [2026-12-01 16:50 UTC]

Research done 2026-12-01: `dump/agent-tooling-research.md` (local file, not in git). Main results:
- Shared skills: use the `skills` CLI with `-a claude-code -a antigravity`. The skill goes into `.agents/skills/`, and `.claude/skills/` gets a relative symlink. Jokateko already works this way.
- Claude plugins: `claude plugin marketplace add` + `claude plugin install <name>@<mp> --scope project`. Both can run again with no error. A committed `enabledPlugins` entry does not download the plugin. A human or CI must run this recipe, because Claude ignores `-y`.
- Antigravity has its own plugins (`agy plugin install`, `.agents/plugins/`, needs a sign-in). Claude plugins do not load in Antigravity. LSP plugins and `security-guidance` are Claude-only.
- Custom agents: Antigravity reads `.agents/agents/<name>.md` with the same `name`/`description`/body. But model names (`inherit`/`flash`/`pro`) and tool names are different. Proposal: one source per agent, generated into both folders (`just agents`).
- New skill candidates: `modern-web-guidance` (Google Chrome), Trail of Bits `differential-review`, `sharp-edges`, `property-based-testing`. Claude plugin candidate: `gopls-lsp`. Remove `daisyui` in part 3.

### [2026-12-01 17:01 UTC]

Follow-up research 2026-12-01: `dump/agent-tooling-research-2.md` (local file, not in git). Always-latest policy from the maintainer. Results:
- MCP: Antigravity uses `serverUrl` with no `type`. A jq recipe (`just mcp-sync`) makes `.agents/mcp_config.json` from `.mcp.json`. Tested: the output is identical to the current file.
- Agent files: Claude ignores unknown keys and drops unknown tool names without a warning. It cannot start an agent with `model: flash` (404).
- skills CLI: latest is 1.9.1 (we pinned 1.7.0). At the first restore, 1.9.1 rewrites `skills-lock.json` to v2 (commit per skill, new hashes). `update -p -y` and `add -a claude-code -a antigravity -y` run without prompts.
- Claude plugins: there is no update-all command. Loop over `claude plugin list --json` (skip `@skills-dir` and `@builtin`) with `claude plugin update <id> --scope project -y`. agy 1.5.21 has no `plugin update` command.
- Policy: the maintainer runs `just update-agents` and reviews the diff. `postCreateCommand` and CI only restore.

### [2026-12-01 17:21 UTC]

Antigravity tests 2026-12-01 (agy 1.5.21, headless `agy -p`), details in `dump/agent-tooling-research-2.md` section 8:
- Antigravity drops an agent file **without a warning** when it has a Claude model name (`sonnet`), `tools` as a comma string, or a `hooks:` block. It ignores `disallowedTools`, `permissionMode`, `memory`, `isolation`.
- An unknown tool name (for example `Read`) stops the agent at once with `tool "Read" not found in registry`. One unknown name in a mixed list is enough.
- No `tools` key = read-only base set in Antigravity, but all tools in Claude. `tools: [read_file]` = read-only. MCP tools stay available through `call_mcp_tool`.
- Tool names: `read_file`, `write_file`, `edit_file`, `run_command`, plus orchestration and MCP tools.
- `.agents/mcp_config.json` is read. `${VAR}` in `command` is not expanded.

### [2026-12-02 09:51 UTC]

Implemented. Design and test results are in the strategy `agent-team`.
- `cmd/genagents` (stdlib + go-toml) with golden, drift and validation tests. `just agents` and `just agents-check`. Six sources in `.agents/agent-src/`, generated into `.claude/agents/` and `.agents/agents/`.
- Git guard `.agents/hooks/git-guard.sh` with 37 test cases (`just test-hooks`). Claude: `.claude/settings.json` PreToolUse Bash. Antigravity: `.agents/hooks.json`, run_command. Two Antigravity fixes found in live tests: (1) the hook does not run in the workspace directory, so the command reads `workspacePaths[0]` from the payload; (2) `decision` is required, and `{}` denied every command. The hook now returns `allow`, or `force_ask` for git writes.
- Skills added with `just skill-add`: modern-web-guidance, differential-review, sharp-edges, property-based-testing, supply-chain-risk-auditor. The lock is now v2 (`skills@latest`). Reviewed: modern-web-guidance runs `npx modern-web-guidance@latest` (use `bunx`, no npx in the devcontainer). The supply-chain-risk-auditor scripts need `uv` and Python (not in the devcontainer). `gopls-lsp` is enabled at project scope.
- Recipes in the new `agents` group, `install-claude`/`install-antigravity` (replace `install-ai-tools`), `gopls` in `install-tools`. `lint` runs the agent checks; CI runs `just lint`; `postCreateCommand` is `just skills claude-plugins`.
- Verified: `just lint test` pass, `jokateko parse` OK, `just install` done.
  - Claude Code lists the six agents with the correct tools. A live `go-tester` subagent had both skills preloaded, and the hook blocked `git tag` (no tag created).
  - Antigravity lists the six agents. `agy --agent go-tester` shows read_file, write_file, edit_file and run_command. The hook stops a git write also when an allow rule for that command exists (force_ask).
- **Open, not fixed (Antigravity issue):** in this devcontainer, `run_command` of a custom agent fails at random with `fork/exec /home/bun/.local/bin/agy: operation not permitted`. Bisect: the same agent file works in a clean workspace; the error comes with MCP servers in `.agents/mcp_config.json` (flaky: the same config passed once and failed once); in the repo it failed 4 of 4 times. The main agent is not affected. `commandExecutionPolicy` `auto` did not help, so I reverted it. In headless `agy -p` the main agent does not wait for subagent results.

### [2026-12-03 07:48 UTC]

Human review: the user read all changes and accepted the task. Criterion 7 is ticked with a known limit: Antigravity lists the six agents and starts them, but a custom agent's run_command can fail with `fork/exec .../agy: operation not permitted` when MCP servers are configured. See strategy `agent-team`, "Known limits".

## Completion Summary
- **Completed At:** 2026-12-03T07:48:46Z

### What Was Done
`cmd/genagents` reads `.agents/agent-src/*.md` (TOML frontmatter), checks names, models, tools and skills, and writes `.claude/agents/` and `.agents/agents/`; `-check` finds drift. `.agents/hooks/git-guard.sh` blocks git writes from Claude Code subagents (exit 2) and asks the user in Antigravity (force_ask); 37 test cases run in `just test-hooks`. New skills: modern-web-guidance, differential-review, sharp-edges, property-based-testing, supply-chain-risk-auditor (skills-lock.json v2). The gopls-lsp plugin is enabled at project scope. New `agents` recipe group, `install-claude` and `install-antigravity`, and `just lint` (also in CI) runs agents-check, mcp-check and test-hooks. AGENTS.md has the Main agent, Feedback and Gates sections; the strategy `agent-team` has the design. Known limit: an Antigravity custom agent's run_command can fail with `fork/exec .../agy: operation not permitted` when MCP servers are configured; the main agent is not affected.

### Why / Rationale
One agent file cannot serve both tools: Antigravity silently drops files with Claude model names, comma-string tools or hooks, and fails on unknown tool names. So one source per agent and a generator with validation keep both tools in step. Models are `inherit` so the user selects the model. Testers and reviewers have limited write rights so that one writer owns each part, and only the main agent changes git state, which the hook enforces.
