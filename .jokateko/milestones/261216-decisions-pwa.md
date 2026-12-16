+++
title = 'Decisions & PWA'
status = 'open'
tags = ['backend', 'feature', 'frontend']
summary = 'Deliver shared UI monorepo, async Decisions with media streaming, and hosted Vite PWA over WebRTC P2P.'
+++

## Overview
Target branch: `decisions-and-pwa`.

Deliver two major features that share a common frontend monorepo, transport abstraction, and binary file streaming architecture:
1. **Phase 1 (`decisions-and-pwa`):** Restructure `web/` into a pnpm workspace (`web/packages/ui`, `web/apps/embedded`, `web/apps/pwa` scaffold), extract `JokatekoTransport` in the UI, and prepare `internal/server` (`APIHandler` + `SSEHub.Subscribe`) for multi-transport dispatch.
2. **Phase 2 (`decisions` branch, built first):** Async human-in-the-loop Decisions with `text`, `mermaid` (when active), `image`, and `video` support, backed by `internal/media` streaming storage and HTTP `Range` (`206 Partial Content`) endpoints.
3. **Phase 3 (`pwa` branch, built second):** Hosted Vite + Solid.js 2.0 PWA at `jokateko.dev/` (deployed via GitHub Pages alongside `/install.sh` and `/jokateko/`) with a landing/connect screen (Scan QR / Enter code) connected to `jokateko serve` over opt-in, authenticated WebRTC P2P (`pion/webrtc/v4`, Google/Cloudflare STUN, optional TURN) with chunked DataChannel streaming and Service Worker Range proxying.

## Invariants
- `jokateko serve` HTTP server is never a PWA (no Web App Manifest, no Service Worker).
- Pure Go (`CGO_ENABLED=0`) remains mandatory.
- Phase 1 and Phase 2 introduce zero new Go or npm dependencies. Phase 3 adds approved `github.com/pion/webrtc/v4`, `vite`, and `vite-plugin-pwa`.
