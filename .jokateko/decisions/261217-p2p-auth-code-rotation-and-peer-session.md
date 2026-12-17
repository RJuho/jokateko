+++
title = 'P2P Auth Code Rotation and Peer Session Invalidation'
status = 'resolved'
priority = 'high'
summary = 'Decide whether rotating the 32+ character authentication code disconnects all existing paired PWA devices immediately or only rotates the pairing secret.'
selection_mode = 'single'
asked_by = 'agent:planner'
selected_options = ['rotate-revokes-all']
tasks = ['261216-implement-hosted-vite-pwa-and-webrtc-p2p']
milestones = ['261216-decisions-pwa']
strategies = ['p2p-authentication-and-credential-rotati']
tags = ['auth', 'backend', 'security']
created_at = '2026-12-17T09:08:48Z'
changed_at = '2026-12-17T09:27:01Z'
answered_at = '2026-12-17T09:14:24Z'
resolved_at = '2026-12-17T09:27:01Z'

[[options]]
id = 'rotate-revokes-all'
label = 'Rotating the code immediately disconnects and invalidates all paired PWA devices'
recommended = true
description = 'One per-workspace secret acts as an instant kill switch. Rotating closes active WebRTC sessions, drops push subscriptions for old sessions, and requires re-entering/re-scanning the new code. Simplest mental model with zero stale peer state.'

[[options]]
id = 'rotate-pairing-only'
label = 'Auth code authorizes initial pairing only; existing devices keep per-device keys until individually revoked'
description = 'Rotating stops new pairings without disconnecting trusted devices. Existing devices are managed separately in `peers.json` (`jokateko peers list` / `revoke`).'

[[options]]
id = 'rotate-all-with-keep-peers-flag'
label = 'Default rotates and revokes all sessions; optional flag keeps existing paired devices'
description = 'Provides the kill-switch default while allowing advanced users to keep existing devices when rotating the pairing code.'
+++

## Question

The daemon caches a random 32+ character authentication code on the host (in `os.UserConfigDir()/jokateko/`, `0600`) and rotates it via CLI, local HTTP GUI button, or local-only API.

When the user rotates the code, what should happen to already-connected and previously paired PWA devices?

## Answer

Recorded in task 261216-implement-hosted-vite-pwa-and-webrtc-p2p and 261217-add-interactive-keyboard-actions-to-joka.
