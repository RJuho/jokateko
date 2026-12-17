+++
title = 'Daemon CLI Keyboard Actions: TTY Input Mode and QR Encoder Dependencies'
status = 'resolved'
priority = 'medium'
summary = 'Choose TTY input mode (single-keypress cbreak via existing golang.org/x/sys vs key+Enter line mode) and QR encoder dependency approach for daemon CLI keyboard actions.'
selection_mode = 'single'
asked_by = 'agent:architect'
selected_options = ['cbreak-xsys-inhouse-qr']
tasks = ['261217-add-interactive-keyboard-actions-to-joka']
milestones = ['261216-decisions-pwa']
strategies = ['p2p-authentication-and-credential-rotati', 'pure-go-dependencies']
decisions = ['261217-p2p-auth-code-rotation-and-peer-session']
tags = ['backend', 'cli', 'dependencies']
created_at = '2026-12-17T09:12:24Z'
changed_at = '2026-12-17T09:27:01Z'
answered_at = '2026-12-17T09:13:58Z'
resolved_at = '2026-12-17T09:27:01Z'

[[options]]
id = 'cbreak-xsys-inhouse-qr'
label = 'Single-keypress cbreak (promote existing golang.org/x/sys) + zero-dep in-house QR encoder'
recommended = true
description = 'Promote already-present `golang.org/x/sys` (`v0.49.0`) from indirect to direct `require` in `go.mod` for cross-platform cbreak mode (single keypress while preserving `Ctrl+C` and `\n` line endings) + cancellable `Poll`/`WaitForMultipleObjects`. Write a small (~300 LOC) zero-dependency pure-Go byte-mode QR encoder for terminal `p` display.'

[[options]]
id = 'cbreak-xsys-qr-dep'
label = 'Single-keypress cbreak (promote golang.org/x/sys) + approve rsc.io/qr or skip2/go-qrcode'
description = 'Promote `golang.org/x/sys` for single-keypress cbreak mode and approve adding a tiny zero-transitive-dep pure-Go QR module (`rsc.io/qr` or `github.com/skip2/go-qrcode`) for terminal QR display.'

[[options]]
id = 'linemode-zero-deps'
label = 'Line mode (key + Enter, zero go.mod changes) + zero-dep in-house QR encoder'
description = 'Zero `go.mod` changes: use stdlib `bufio.Scanner` (`key + Enter` like Vite dev server) and a zero-dependency in-house QR encoder. No terminal-mode switching required, at the cost of pressing Enter after each shortcut key.'
+++

## Question

For task `261217-add-interactive-keyboard-actions-to-joka` (interactive keyboard shortcuts in `jokateko serve`), please choose the TTY input mechanism and QR encoder dependency approach.

Also feel free to note in your comment whether we should:
1. Wire the existing unwired `[server] open_browser` config key on startup using the same browser-launch helper.
2. Support terminal `OSC 52` clipboard fallback when running over SSH / inside a devcontainer without `pbcopy`/`wl-copy`/`xclip`.

## Answer

Recorded in task 261217-add-interactive-keyboard-actions-to-joka alongside safe [server] open_browser startup wiring.
