+++
title = 'Single source of truth for Claude Code and Antigravity harness files'
status = 'done'
priority = 'medium'
tags = ['devops', 'docs', 'housekeeping']
summary = 'Made .agents/agent-src/, .agents/mcp-src.json, and skills-lock.json the single tracked sources of truth for Claude Code and Antigravity, removed and gitignored all generated harness files, and wired automatic generation into harness install and devcontainer setup.'
created_at = '2026-12-08T12:06:54Z'
changed_at = '2026-12-08T12:37:00Z'
+++

## Goal

Make `.agents/agent-src/` and a single MCP source file (`.agents/mcp-src.json`) the only git-tracked sources of truth for Claude Code and Antigravity. Remove generated agent and MCP files from Git, add them to `.gitignore`, and run the generators automatically when an AI harness is installed or set up.

## Audit of Other Committed Non-SSOT Features

1. **Skill symlinks (`skills-lock.json` vs `.claude/skills/*`):** 9 symlinks in `.claude/skills/` are committed in Git and point into gitignored `.agents/skills/`, so they dangle in every fresh clone. `cmd/genagents` also checks `.claude/skills/` with `os.Lstat` instead of `skills-lock.json`. Fix: remove and gitignore `.claude/skills/`, recreate symlinks from `skills-lock.json` in `just skills`, and validate skills against `skills-lock.json` in `cmd/genagents`.
2. **Claude plugin list (`justfile` vs `.claude/settings.json`):** `gopls-lsp@claude-plugins-official` is duplicated in `justfile` (`claude_plugins`) and `.claude/settings.json` (`enabledPlugins`). Fix: read project plugins in `just claude-plugins` directly from `.claude/settings.json`.
3. **Hook wiring (`.claude/settings.json` vs `.agents/hooks.json`):** The script `.agents/hooks/git-guard.sh` is shared, but hook registration is duplicated manually in `.claude/settings.json` (`Bash`) and `.agents/hooks.json` (`run_command`) with no sync check. Tradeoff: keeping them committed keeps `git-guard` active immediately after `git clone`; generating and gitignoring them removes all files from `.claude/` but activates `git-guard` only after setup runs.
4. **Already SSOT (no change needed):** `CLAUDE.md` is a symlink to `AGENTS.md` (single content). Non-AI generated build files (`queries.sql.go`, `generated.ts`, `licenses.json`) are outside AI-harness scope.

## Plan

1. **Agents (`cmd/genagents`):**
   - Remove `.claude/agents/*.md` and `.agents/agents/*.md` from Git and add both folders to `.gitignore` and `.dockerignore`.
   - Validate `claude.skills` against `skills-lock.json` instead of `.claude/skills/`.
   - Update `-check` so it always parses, validates, and renders sources in memory, and checks disk drift only for output folders that exist (so CI passes in a fresh clone while local dev catches drift); add `-strict` for tests and explicit full checks.
   - Update `.agents/agent-src/security-reviewer.md` to reference `.agents/mcp-src.json`.
2. **MCP (`cmd/genmcp`):**
   - Create `.agents/mcp-src.json` as the single committed MCP server list (with optional per-server `targets`).
   - Add pure-Go `cmd/genmcp` (with unit and golden tests) to generate gitignored `.mcp.json` and `.agents/mcp_config.json`, validate strictly (no unknown keys, no `${VAR}`, valid transports and required fields), and support `-check` / `-strict` matching `cmd/genagents`.
   - Remove `.mcp.json` and `.agents/mcp_config.json` from Git and add them to `.gitignore` and `.dockerignore`.
3. **Skills & Plugins (`justfile`):**
   - Remove committed `.claude/skills/*` symlinks, add `.claude/skills/` to `.gitignore` and `.dockerignore`, and create/prune them from `skills-lock.json` in `just skills`.
   - Read enabled plugins in `just claude-plugins` from `.claude/settings.json` and remove the duplicated `claude_plugins` variable.
4. **Harness Install & Setup (`justfile`, `.devcontainer/devcontainer.json`):**
   - Add `just ai-setup` (`skills`, `agents`, `mcp-sync`, `claude-plugins`).
   - Run `skills`, `agents`, `mcp-sync` (and `claude-plugins` for Claude) at the end of `just install-claude` and `just install-antigravity`.
   - Update `.devcontainer/devcontainer.json` `postCreateCommand` to `just ai-setup`.
   - Re-run `agents` and `mcp-sync` in `just update-agents`.
5. **Docs & Strategies:**
   - Update `AGENTS.md`, `CONTRIBUTING.md`, and Jokateko strategies `agent-team` and `project-structure`.

## Open Decisions (Await Human Approval)

- Confirm `.agents/mcp-src.json` + pure-Go `cmd/genmcp` vs `jq` in `justfile` vs keeping `.mcp.json` committed.
- Confirm removing and gitignoring `.claude/skills/*` symlinks.
- Confirm whether to keep `.claude/settings.json` + `.agents/hooks.json` committed (reading plugins from `.claude/settings.json`) or also generate and gitignore both from a single hook/settings source.
- Confirm whether `Go` (`gopls mcp`) should target both tools or Antigravity only.

## Acceptance Criteria

- [x] `.claude/agents/` and `.agents/agents/` are removed from Git, gitignored, and generated from `.agents/agent-src/`
- [x] `.mcp.json` and `.agents/mcp_config.json` are removed from Git, gitignored, and generated from one MCP source file in `.agents/`
- [x] `cmd/genagents` validates skills against `skills-lock.json` and `-check` passes in clean CI clones while detecting local drift
- [x] MCP generator (`cmd/genmcp` or approved alternative) validates the MCP source, generates both configs, and passes tests
- [x] `just install-claude`, `just install-antigravity`, `just ai-setup`, and `.devcontainer/devcontainer.json` generate agent and MCP files automatically
- [x] Approved audit items (`.claude/skills/` symlinks, plugin list deduplication, and hooks decision) are implemented
- [x] `AGENTS.md`, `CONTRIBUTING.md`, `agent-team`, and `project-structure` strategies reflect the new single-source-of-truth layout
- [x] `just lint test`, clean-clone `-check` verification, and `./bin/jokateko parse` pass

## Notes

### [2026-12-08 12:14 UTC]

Approved design decisions on `main`:
1. Pure-Go `cmd/genmcp` reading `.agents/mcp-src.json` and generating gitignored `.mcp.json` and `.agents/mcp_config.json`.
2. Loaded skills from `skills-lock.json` are gitignored like dependencies (remove committed `.claude/skills/*` symlinks, gitignore `.claude/skills/`, recreate symlinks in `just skills`, validate skills against `skills-lock.json` in `cmd/genagents`). Repo-owned custom skills, if added later, stay in Git.
3. Keep `.claude/settings.json` and `.agents/hooks.json` committed so `git-guard` is active immediately after clone; read enabled plugins in `just claude-plugins` from `.claude/settings.json`.
4. Target `Go` (`gopls mcp`) to Antigravity only (`"targets": ["antigravity"]`); Claude Code keeps the `gopls-lsp` plugin.

## Completion Summary
- **Completed At:** 2026-12-08T12:37:00Z

### What Was Done
- Removed 23 generated and symlinked harness files (.claude/agents/*, .agents/agents/*, .claude/skills/*, .mcp.json, .agents/mcp_config.json) from Git and ignored them in .gitignore and .dockerignore.
- Updated cmd/genagents to validate all skills-lock.json keys (kebab-case, blocking path traversal) and check agent skills against skills-lock.json; updated -check to validate sources in clean CI clones while detecting local drift when output directories exist, and added -strict.
- Added pure-Go cmd/genmcp reading .agents/mcp-src.json (with optional per-server targets, Go targeted to Antigravity only, strict JSON/URL/${VAR} validation, atomic writes, -check and -strict, plus unit, golden, property, and fuzz tests).
- Updated justfile (ai-setup, hardened skills symlink sync from skills-lock.json, claude-plugins reading .claude/settings.json, install-claude, install-antigravity, update-agents, mcp-sync/mcp-check via cmd/genmcp) and .devcontainer/devcontainer.json (postCreateCommand: just ai-setup).
- Updated .agents/agent-src/security-reviewer.md, AGENTS.md, CONTRIBUTING.md, and the agent-team and project-structure strategies.

### Why / Rationale
Keeping generated Claude Code and Antigravity outputs in Git duplicated source-of-truth definitions and left dangling .claude/skills/ symlinks in fresh clones. Generating gitignored outputs from single tracked sources in .agents/ and skills-lock.json keeps both AI harnesses consistent side by side while keeping .claude/settings.json and .agents/hooks.json committed so git-guard remains active immediately after git clone.
