+++
title = 'WebRTC Signaling Architecture for Hosted PWA'
status = 'resolved'
priority = 'high'
summary = 'Choose how the static jokateko.dev PWA and local jokateko serve daemon exchange WebRTC SDP offers/answers and ICE candidates across NATs.'
selection_mode = 'single'
asked_by = 'agent:planner'
selected_options = ['relay-plus-selfhost-and-manual']
tasks = ['261216-implement-hosted-vite-pwa-and-webrtc-p2p']
milestones = ['261216-decisions-pwa']
strategies = ['p2p-authentication-and-credential-rotati']
tags = ['api', 'backend', 'frontend', 'security']
created_at = '2026-12-17T09:08:48Z'
changed_at = '2026-12-17T09:27:01Z'
answered_at = '2026-12-17T09:16:20Z'
resolved_at = '2026-12-17T09:27:01Z'

[[options]]
id = 'relay-plus-selfhost-and-manual'
label = 'Blind WebSocket relay protocol (default hosted URL + jokateko signal self-host) + manual QR/copy-paste SDP fallback'
recommended = true
description = 'Supports seamless automatic reconnect on mobile via a configurable `[p2p] signaling_url`, ships a lightweight `jokateko signal` self-hostable relay command (and optional Cloudflare Worker reference), and keeps an offline/manual SDP fallback when no relay is configured.'

[[options]]
id = 'selfhost-relay-only'
label = 'Self-hosted relay only (jokateko signal, no default hosted relay URL)'
description = 'Zero hosted infrastructure under `jokateko.dev`. Users run `jokateko signal` (or deploy the relay worker) and set `[p2p] signaling_url` in `config.toml`.'

[[options]]
id = 'manual-sdp-only'
label = 'Serverless manual QR / copy-paste SDP exchange only'
description = 'No signaling relay at all. Every new connection or mobile reconnect requires scanning or pasting SDP offer and answer again.'
+++

## Question

`jokateko.dev/` is hosted as a static site on GitHub Pages, so WebRTC peers need a way to exchange SDP offers, answers, and ICE candidates to connect behind NATs.

With the 32+ character auth code, we can derive a blind signaling room ID (`HMAC-SHA256`) and encrypt SDP payloads end-to-end (`HKDF + AES-256-GCM`), so a stateless signaling relay never learns the auth code or SDP contents. Which signaling strategy should we implement?

```mermaid
sequenceDiagram
    participant PWA as PWA (jokateko.dev)
    participant Relay as Stateless Signal Relay
    participant Daemon as Local jokateko serve
    Note over PWA,Daemon: Room ID = HMAC(auth_code, "room")
    Daemon->>Relay: Subscribe(room_id)
    PWA->>Relay: AES-GCM(auth_code, SDP Offer)
    Relay-->>Daemon: Forward ciphertext
    Daemon->>Relay: AES-GCM(auth_code, SDP Answer)
    Relay-->>PWA: Forward ciphertext
    PWA<<->>Daemon: Direct WebRTC DTLS + P2P DataChannels
```

## Answer

Recorded in task 261216-implement-hosted-vite-pwa-and-webrtc-p2p and implementation plan.
