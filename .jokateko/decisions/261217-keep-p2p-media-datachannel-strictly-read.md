+++
title = 'Keep P2P Media DataChannel Strictly Read-Only (Half-Duplex)'
status = 'resolved'
priority = 'medium'
summary = 'Confirm whether the P2P media DataChannel stays strictly read-only (daemon to PWA) matching Phase 2 internal/media security invariants.'
selection_mode = 'single'
asked_by = 'agent:planner'
selected_options = ['readonly-half-duplex']
tasks = ['261216-implement-hosted-vite-pwa-and-webrtc-p2p']
milestones = ['261216-decisions-pwa']
strategies = ['p2p-authentication-and-credential-rotati']
tags = ['api', 'backend', 'security']
created_at = '2026-12-17T09:08:48Z'
changed_at = '2026-12-17T09:27:01Z'
answered_at = '2026-12-17T09:13:00Z'
resolved_at = '2026-12-17T09:27:01Z'

[[options]]
id = 'readonly-half-duplex'
label = 'Keep P2P media DataChannel strictly read-only (daemon -> PWA)'
recommended = true
current = true
description = 'Preserves the Phase 2 half-duplex security boundary: remote browsers can view Decision images and stream Range videos, but cannot upload binary files onto the daemon host.'

[[options]]
id = 'bidirectional-media-upload'
label = 'Add browser-to-daemon media uploads over the P2P media DataChannel'
description = 'Allows attaching images or videos from the PWA to Decisions, requiring new write and validation paths in `internal/media` and `internal/service`.'
+++

## Question

The original Phase 3 task text mentioned streaming writes into `internal/media`, while Phase 2 intentionally locked `internal/media` and `GET /api/media/{id}` to strictly half-duplex read-only (daemon -> browser, zero browser uploads).

Should the WebRTC `media` DataChannel stay strictly read-only (32 KiB chunked byte-range reads with `BufferedAmount` backpressure and SHA-256 verification)?

## Answer

Recorded in task 261216-implement-hosted-vite-pwa-and-webrtc-p2p and implementation plan.
