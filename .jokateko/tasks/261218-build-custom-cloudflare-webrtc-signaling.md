+++
title = 'Build custom Cloudflare WebRTC signaling server with PoW and strict limits'
status = 'backlog'
priority = 'medium'
milestone = '261216-decisions-pwa'
tags = ['api', 'backend', 'devops', 'feature', 'security']
summary = "Design and build Jokateko's own custom Cloudflare WebRTC blind signaling server (no_nodejs_compat, PoW anti-abuse + Turnstile evaluation, strict payload limits, and DO/D1/KV + single-vs-multi DO evaluation) and ensure reliable local and remote pairing."
created_at = '2026-12-18T07:03:33Z'
changed_at = '2026-12-18T07:03:33Z'
+++

## Goal
Design, evaluate, and implement Jokateko's own custom WebRTC blind signaling server (targeting Cloudflare Workers for `https://signal.jokateko.dev`), and verify reliable end-to-end local and remote signaling between `jokateko serve` and the hosted PWA (`web/apps/pwa`).

## Required Targets & Constraints
- **Cloudflare Workers Runtime Compatibility:** Enforce pure Web Standards with zero Node.js polyfills in Wrangler config:
  ```json
  {
    "compatibility_flags": [
      "no_nodejs_compat",
      "no_nodejs_compat_v2"
    ]
  }
  ```
- **Zero-Knowledge Blind Relay Invariant:** The signaling server must only see `roomID` (`HMAC-SHA256`), opaque AES-256-GCM envelopes, and session routing metadata. It must never receive Auth Codes, plaintext SDP, or workspace data.
- **Anti-Abuse / Captcha / Proof of Work:**
  - Design and implement a lightweight non-interactive abuse gate such as a cryptographic Proof-of-Work (PoW) challenge that works cleanly for both the headless Go CLI daemon and the browser PWA.
  - Explicitly evaluate **Cloudflare Turnstile**: confirm whether Turnstile is incompatible with headless Go CLI daemon connections (as expected) and document whether optional Turnstile protection makes sense for browser-side client connects only, or if unified PoW is strictly better.
- **Strict Signaling Size & Resource Limits:**
  - Enforce tight hard caps on signaling payload bytes (e.g., max SDP/ICE envelope size, max WebSocket frame / HTTP request body size, max query/header lengths, max active peers per room, and per-IP / per-room rate limits).
  - Document exact byte budgets based on real `pion/webrtc` and browser SDP offers/answers + ICE candidates.
- **Storage & Coordination Evaluation (validate before coding):**
  - Compare **Durable Objects (WebSocket Hibernation)** vs **Cloudflare D1** vs **Cloudflare KV** across:
    - Real-time latency and delivery consistency (e.g., KV eventual consistency and write limits, D1 polling overhead vs DO instant push).
    - Cloudflare Free and Paid tier limits (requests, GB-s duration, storage reads/writes).
    - Cost under idle 24/7 connected daemons (noting SSE prevents DO hibernation whereas WebSocket Hibernation eliminates idle duration billing).
  - Evaluate **Single Durable Object vs Multiple Durable Objects**:
    - Compare one DO per `roomID` vs sharded fixed pool of N DOs vs a single global DO.
    - Analyze request throughput limits, memory/connection isolation, fault blast radius, free-tier math, and automatic cleanup via DO Alarms.
  - Use Jokateko Decisions (`ask_decision`) to align on architectural trade-offs before implementation.
- **Daemon, PWA, and Local Dev Alignment:**
  - Align `internal/p2p` (Go daemon) and `web/apps/pwa` (hosted PWA) with the chosen signaling protocol (e.g., WebSocket Hibernation if Durable Objects are chosen, keeping `CGO_ENABLED=0` and strict dependency rules).
  - Diagnose and fix local signaling usability (`just pwa-preview` + `jokateko serve`) so local testing works reliably out of the box with clear connection diagnostics and error messages in both CLI and browser UI.

## Acceptance Criteria
- [ ] Architecture evaluation compares Durable Objects (WebSocket Hibernation), Cloudflare D1, and Cloudflare KV, and compares single DO vs sharded/per-room multiple DOs, with user Decisions resolved via Jokateko.
- [ ] Abuse protection evaluation documents Cloudflare Turnstile feasibility vs Proof-of-Work (PoW), and implements the chosen PoW/anti-abuse gate in signaling server, Go daemon, and PWA.
- [ ] Cloudflare Worker project uses `"compatibility_flags": ["no_nodejs_compat", "no_nodejs_compat_v2"]` and passes local Wrangler / unit tests with zero Node.js compat dependencies.
- [ ] Strict payload size limits, room/subscriber caps, and rate limits are enforced and covered by automated tests (including oversized-envelope rejection and invalid PoW rejection).
- [ ] Go daemon (`internal/p2p`) and hosted PWA (`web/apps/pwa`) connect end-to-end through both local dev signaling (`just pwa-preview`) and the Cloudflare Worker implementation, verified by automated tests.
- [ ] Security review (`security-reviewer`) passes on the signaling Worker, PoW gate, and Go/PWA protocol changes.
