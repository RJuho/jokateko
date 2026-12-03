#!/usr/bin/env bash
# Tests for git-guard.sh. Run: just test-hooks
set -uo pipefail

guard="$(dirname "$0")/git-guard.sh"
fail=0

claude() { jq -cn --arg c "$1" --arg a "${2:-}" '{tool_name: "Bash", tool_input: {command: $c}} + (if $a == "" then {} else {agent_id: $a, agent_type: "go-coder"} end)'; }
agy() { jq -cn --arg c "$1" '{hookEventName: "PreToolUse", toolCall: {name: "run_command", args: {CommandLine: $c}}}'; }

# expect <name> <want exit> <want stdout pattern> <payload>
expect() {
	local out rc
	out=$(bash "$guard" <<<"$4" 2>/dev/null)
	rc=$?
	if [[ $rc != "$2" || ! $out =~ $3 ]]; then
		echo "FAIL $1: exit $rc (want $2), stdout '$out' (want /$3/)"
		fail=1
	fi
}

# Claude subagent: git writes are blocked (exit 2).
for c in "git commit -m x" "git push" "git -C /repo commit -am x" "cd web && git stash" "git tag v9" \
	"git branch new-feature" "git branch -D old" "git checkout main" "git reset --hard" "FOO=1 git add ." \
	"bash -c 'git commit -m x'" "echo x | git apply" "timeout 5 git pull" "(git merge dev)" "git worktree add ../x"; do
	expect "subagent blocks: $c" 2 '^$' "$(claude "$c" agent-1)"
done

# Claude subagent: read-only git and other commands are allowed.
for c in "git status" "git diff --stat" "git log -5" "git show HEAD" "git branch" "git branch -a" "git branch --show-current" \
	"git tag" "git tag -l 'v*'" "git stash list" "git worktree list" "git -C web status" "go test ./..." \
	"grep -rn commit internal" "just lint test" "gitleaks detect" "git rev-parse --git-dir"; do
	expect "subagent allows: $c" 0 '^$' "$(claude "$c" agent-1)"
done

# Claude main agent: never blocked.
expect "main agent may commit" 0 '^$' "$(claude "git commit -m x")"

# Antigravity: git writes always ask the user (force_ask); other commands are allowed.
expect "agy force-asks for commit" 0 '"decision":"force_ask"' "$(agy "git commit -m x")"
expect "agy force-asks for push" 0 '"decision":"force_ask"' "$(agy "cd /repo && git push origin main")"
expect "agy allows status" 0 '"decision":"allow"' "$(agy "git status")"
expect "agy allows go test" 0 '"decision":"allow"' "$(agy "go test ./...")"

# Other payloads (no command) are allowed.
expect "claude read tool" 0 '^$' '{"tool_name":"Read","tool_input":{"file_path":"x"},"agent_id":"a"}'

if ((fail)); then
	echo "git-guard tests failed"
	exit 1
fi
echo "git-guard tests passed"
