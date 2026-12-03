+++
title = 'Plan devcontainer: add uv, evaluate Node instead of Bun'
status = 'backlog'
priority = 'low'
tags = ['devcontainer', 'refactor']
summary = 'Plan two devcontainer changes: add `uv` so that Python-based agent skills can run, and find out if Node (official devcontainer image) can replace Bun.'
created_at = '2026-12-03T07:49:52Z'
changed_at = '2026-12-03T07:49:52Z'
+++

## Context
The devcontainer has no `uv`, Python or `npx`. Because of this:
- The scripts of the `supply-chain-risk-auditor` skill cannot run, so `security-reviewer` uses the skill only as a checklist.
- `modern-web-guidance` tells agents to use `npx`; the `web-coder` prompt replaces it with `bunx`.

Node has an official devcontainer image (`mcr.microsoft.com/devcontainers/javascript-node`) and features. Bun has no official devcontainer image, so the project builds its own image (`ghcr.io/rjuho/jokateko-devcontainer`).

Bun is part of the locked stack (AGENTS.md section 2: the Bun 1.4 bundler makes the single-file `web/dist/index.html`). A change from Bun to Node needs human approval. This task is a plan first; do not change the stack before the human decides.

## Plan scope
1. **uv:** add `uv` to the devcontainer (devcontainer feature or install recipe, latest version). Check that the `supply-chain-risk-auditor` scripts run. Remove the "uv/Python are missing" note from `security-reviewer` if they run.
2. **Node instead of Bun:** compare for each Bun use in the repo:
   - bundler (single self-contained HTML, inlined CSS and JS),
   - `bun test` unit tests,
   - package manager and lock file (`bun.lock`),
   - `bunx` in the justfile, the skills CLI and the agent prompts,
   - Playwright and Lighthouse runs,
   - CI, Dockerfiles and the devcontainer image.
   For each one, give the Node replacement, the new dependencies (a bundler such as esbuild or Vite, a test runner), and the effect on build time and on the supply chain.
3. Option: keep Bun, but base the devcontainer on the official Node image and add Bun as a feature. Compare this with a full change.
4. Write the result and a recommendation into this task, and ask the human for a decision.

## Acceptance criteria
- [ ] Plan for `uv` in the devcontainer, with the install method and the version policy (always latest).
- [ ] List of all Bun uses in the repo, with the Node replacement for each.
- [ ] New dependencies and supply-chain effect of a change to Node are listed.
- [ ] Options compared: (a) keep Bun, (b) official Node image + Bun, (c) full change to Node.
- [ ] Recommendation in the task, and the human has decided.
- [ ] Follow-up implementation tasks created for the decision.
