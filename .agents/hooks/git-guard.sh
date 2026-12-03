#!/usr/bin/env bash
# Git guard: a PreToolUse hook for Claude Code and Antigravity.
#
# Only the main agent changes git state, and only when the user asks (AGENTS.md).
# The hook reads the tool call (JSON) on stdin:
#   - Claude Code (tool_input.command): a git write command from a subagent
#     (the input has agent_id) is blocked with exit code 2. The main agent is not blocked.
#   - Antigravity (toolCall.args.CommandLine): its hook input does not tell a
#     subagent from the main agent, so a git write always asks the user ("decision": "force_ask").
#     Other commands get "decision": "allow" (Antigravity requires a decision; no output denies).
# Read-only git commands (status, diff, log, show, ...) are always allowed.
#
# Requires jq. Without jq the hook warns and allows the call.
set -uo pipefail

input=$(cat)

if ! command -v jq >/dev/null 2>&1; then
	echo "git-guard: jq not found, git commands are not checked" >&2
	[[ $input == *'"toolCall"'* ]] && echo '{"decision":"allow"}'
	exit 0
fi

if jq -e 'has("toolCall")' >/dev/null 2>&1 <<<"$input"; then
	tool=antigravity
	cmd=$(jq -r '.toolCall.args.CommandLine // ""' <<<"$input")
else
	tool=claude
	cmd=$(jq -r '.tool_input.command // ""' <<<"$input")
	agent_id=$(jq -r '.agent_id // ""' <<<"$input")
fi

# git_write_in prints the first git write command in the text, if any.
git_write_in() {
	local text=$1 seg
	# Split on command separators and subshell brackets.
	text=${text//\$(/;}
	text=${text//&&/;}
	text=${text//||/;}
	text=$(tr '|()`\n' ';;;;;' <<<"$text")
	local IFS=';'
	for seg in $text; do
		check_segment "$seg" && return 0
	done
	return 1
}

# check_segment returns 0 (and prints it) when one simple command is a git write.
check_segment() {
	local IFS=$' \t' # the caller splits on ";", this function on blanks
	local -a w
	read -r -a w <<<"${1//[\"\']/ }"
	local i=0 n=${#w[@]}
	# Skip VAR=value prefixes and wrapper commands (bash -c, env, timeout 5, ...).
	while ((i < n)); do
		case ${w[i]} in
		*=*) ((i++)) ;;
		bash | sh | zsh | env | command | exec | sudo | nohup | nice | time | xargs | eval) ((i++)) ;;
		-*) ((i++)) ;;
		[0-9]*) ((i++)) ;;
		timeout) ((i++)) ;;
		*) break ;;
		esac
	done
	((i < n)) || return 1
	[[ ${w[i]} == git || ${w[i]} == */git ]] || return 1
	((i++))
	# Skip git global options; -C and -c take a value.
	while ((i < n)); do
		case ${w[i]} in
		-C | -c) ((i += 2)) ;;
		-*) ((i++)) ;;
		*) break ;;
		esac
	done
	((i < n)) || return 1
	local sub=${w[i]} args=("${w[@]:i+1}")
	case $sub in
	commit | push | pull | reset | checkout | switch | restore | rebase | merge | clean | cherry-pick | revert | am | apply | add | rm | mv | gc | prune | update-ref | filter-branch | replace | notes | init | submodule)
		echo "git $sub"
		return 0
		;;
	stash)
		[[ ${args[0]:-} == list || ${args[0]:-} == show ]] && return 1
		echo "git stash ${args[0]:-push}"
		return 0
		;;
	worktree)
		[[ ${args[0]:-} == list ]] && return 1
		echo "git worktree ${args[0]:-}"
		return 0
		;;
	tag)
		# git tag, git tag -l/--list <pattern> and git tag --contains/--points-at only read.
		[[ ${#args[@]} -eq 0 || ${args[0]} == -l || ${args[0]} == --list || ${args[0]} == -n* || ${args[0]} == --contains || ${args[0]} == --points-at ]] && return 1
		echo "git tag"
		return 0
		;;
	branch)
		local a
		for a in "${args[@]}"; do
			case $a in
			-a | -r | -v | -vv | -l | --list | --all | --remotes | --show-current | --verbose | --no-color | --color* | --sort=* | --format=* | --merged* | --no-merged* | --contains* | --points-at*) ;;
			*)
				echo "git branch $a"
				return 0
				;;
			esac
		done
		return 1
		;;
	esac
	return 1
}

if found=$(git_write_in "$cmd"); then
	reason="'$found' changes git state. Only the main agent may change git state, and only when the user asks (AGENTS.md, Main agent)."
	if [[ $tool == antigravity ]]; then
		jq -cn --arg r "$reason" '{decision: "force_ask", reason: $r}'
		exit 0
	fi
	if [[ -n $agent_id ]]; then
		echo "git-guard: blocked in subagent: $reason Report the change to the main agent instead." >&2
		exit 2
	fi
	exit 0
fi

[[ $tool == antigravity ]] && echo '{"decision":"allow"}'
exit 0
