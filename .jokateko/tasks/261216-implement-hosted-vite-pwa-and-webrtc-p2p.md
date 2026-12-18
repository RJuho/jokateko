+++
title = 'Implement hosted Vite PWA and WebRTC P2P transport'
status = 'done'
priority = 'high'
milestone = '261216-decisions-pwa'
tags = ['api', 'backend', 'dependencies', 'feature', 'frontend', 'security']
summary = 'Delivered the standalone hosted Vite PWA (web/apps/pwa), redesigned Through the Glass brand assets, and pure-Go CGO_ENABLED=0 WebRTC P2P daemon transport with host-cached auth codes, Web Push notifications, and prompted hourly updates.'
dependencies = ['261216-verify-decisions-e2e-accessibility-secur']
created_at = '2026-12-16T11:06:39Z'
changed_at = '2026-12-18T07:03:33Z'
+++

## Specification
Implement the standalone hosted Vite PWA at `jokateko.dev/` (single domain on GitHub Pages) and pure-Go WebRTC P2P daemon transport on branch `pwa` (branched from `decisions-and-pwa` after `decisions` merges).

Approved Phase 3 dependencies:
- Go (`CGO_ENABLED=0`): `github.com/pion/webrtc/v4`
- npm (`web/apps/pwa` only, never embedded in the Go binary): `vite`, `vite-plugin-pwa`

Hard constraint: `jokateko serve` HTTP server is never a PWA (no Service Worker, no Web App Manifest).

### 1. Go daemon WebRTC P2P engine (`internal/p2p`)
- Opt-in `[p2p]` configuration (`enabled = false` by default), default STUN servers (`stun:stun.l.google.com:19302`, `stun:stun.cloudflare.com:3478`), optional `[[p2p.turn_servers]]` reading secrets from environment variables (`credential_env`), and configurable signaling URL.
- Device pairing and cryptographic peer trust (`jokateko pair`, `jokateko peers list`, `jokateko peers revoke <id>`), storing authorized peer identities in `os.UserConfigDir()/jokateko/peers.json` (`0600`), never inside `.jokateko/`.
- Dual DataChannel protocol:
  - `rpc` (ordered, reliable): JSON request/response frames dispatched directly to `server.APIHandler()` plus real-time push events from `SSEHub.Subscribe()`.
  - `media` (ordered, reliable, binary): 32 KiB chunked streaming with `BufferedAmount` backpressure, byte-range reads from `internal/media.OpenRange`, streaming writes into `internal/media`, and SHA-256 verification.

### 2. Hosted Vite PWA (`web/apps/pwa`, deployed to `jokateko.dev/` via GitHub Pages)
- Vite + lightweight `@solidjs/compiler` Vite plugin (zero Babel, identical Solid 2.0 compilation to `@jokateko/embedded`) + `vite-plugin-pwa` (`injectManifest` with custom `src/sw.ts`).
- Index (`/`) serves the Jokateko project welcome/landing view with primary actions to **Scan QR code** or **Enter pairing code** from a running `jokateko serve` daemon (plus install command and link to `/jokateko/` demo board). Once paired/connected, switches seamlessly into the live `@jokateko/ui` Solid 2.0 app (board, calendar, strategies, glossary, decisions).
- `WebRtcTransport` implementing `JokatekoTransport` from `@jokateko/ui`.
- Service Worker (`sw.ts`) precaches the app shell, explicitly excludes `^/install\.sh$` and `^/jokateko(/|$)` from navigation/fetch interception so the installer script and static demo board stay untouched, and intercepts `GET /__p2p/media/{id}` (including `Range` headers) via `MessageChannel` to stream chunks from WebRTC into `206 Partial Content` / `200 OK` `ReadableStream` responses so native `<img>` and `<video>` work with seeking.
- Update `.github/workflows/pages.yml` to build `web/apps/pwa` into the GitHub Pages artifact root alongside `site/CNAME`, `site/install.sh`, and exported `site/jokateko/`.
- Pairing and connection status UI (workspace switcher, direct vs TURN status, QR / pairing code flow).

### 3. Visual Brand Redesign ("Through the Glass" Logo, Icon, and Cover)
- Redesign the Jokateko logo as **"through the glass"** to match the Swiss Grid + Reeded/Liquid Glass visual design system (`web-ui-design-system` strategy).
- Redesign the app icon (PWA icons, maskable icons, favicon, and UI mark) using the same fluted/liquid glass style with **colored vertical stripes on glass symbolizing Kanban columns/tables**.
- Update the landing page hero/visuals and regenerate the README cover photo (`tests/screenshots/cover.html`, `just screenshots`, `.github/assets/cover.jpg`) to match the new glass design system and logo.

## Acceptance Criteria
- [x] `internal/p2p` compiles cleanly with `CGO_ENABLED=0`, is opt-in (disabled by default), and rejects unauthorized peers
- [x] Dual DataChannel `rpc` and `media` protocols pass Go unit and integration tests including Range streaming, backpressure, and SHA-256 checks
- [x] `web/apps/pwa` builds cleanly for `jokateko.dev/` with landing/connect screen, Vite PWA manifest, new glass Kanban-stripe icons, and custom `sw.ts` media Range proxy that bypasses `/install.sh` and `/jokateko/`
- [x] "Through the glass" logo, Kanban-striped glass icon, and updated README cover photo (`tests/screenshots/` + `.github/assets/cover.jpg`) match the current design system
- [x] `.github/workflows/pages.yml` deploys PWA at `jokateko.dev/` while preserving `/install.sh` and `/jokateko/`
- [x] Embedded `jokateko serve` HTTP output remains strictly non-PWA (no manifest, no Service Worker)
- [x] Playwright E2E test verifies live sync, mutations, and video streaming between `web/apps/pwa` and `jokateko serve --p2p`, and `security-reviewer` signs off

## Notes

### [2026-12-17 09:11 UTC]

Planning update:
- Added Tier-2 strategies: `p2p-authentication-and-credential-rotati` (32+ char host-cached auth code, DTLS-bound mutual handshake, local-only rotation via CLI / local HTTP GUI / local-only API) and `pwa-automatic-updates-and-reload-policy` (startup + 1-hour SW update checks, full-width topbar `Update available - Reload to update`, prompted reload).
- Opened 4 architectural Decisions for human review:
  - `261217-webrtc-signaling-architecture-for-hosted`
  - `261217-p2p-auth-code-rotation-and-peer-session`
  - `261217-push-notifications-delivery-and-payload`
  - `261217-keep-p2p-media-datachannel-strictly-read`
- Created companion Backlog task `261217-add-interactive-keyboard-actions-to-joka` (with Decision `261217-daemon-cli-keyboard-actions-tty-input-mo`) for daemon CLI keyboard actions.
- Detailed implementation plan written for human approval before coding.

### [2026-12-17 09:27 UTC]

Human Decisions resolved and locked into plan:
- `261217-webrtc-signaling-architecture-for-hosted`: **relay-plus-selfhost-and-manual** (blind relay protocol + configurable `[p2p] signaling_url` + `jokateko signal` self-host + manual SDP fallback).
- `261217-p2p-auth-code-rotation-and-peer-session`: **rotate-revokes-all** (rotating the 32+ char auth code immediately disconnects and invalidates all paired PWA devices and drops old push subscriptions).
- `261217-push-notifications-delivery-and-payload`: **webpush-encrypted-title** (direct pure-Go RFC 8291 `aes128gcm` + RFC 8292 VAPID Web Push with E2E-encrypted Decision title and ID).
- `261217-keep-p2p-media-datachannel-strictly-read`: **readonly-half-duplex** (P2P `media` DataChannel stays strictly read-only daemon -> PWA).

### [2026-12-17 13:54 UTC]

Implementation complete and moved to `in_review`:
- Go backend (`internal/config`, `internal/p2p`, `internal/server`, `cmd/jokateko`): opt-in `[p2p]` (`pion/webrtc/v4`, `CGO_ENABLED=0`), 43-char `crypto/rand` host-cached auth code (`0600`), strict `sha-256` + negotiated DTLS cert mutual HMAC handshake, blind HTTP/SSE signaling relay (`jokateko signal`) + manual SDP fallback, read-only 32 KiB Range `media` DataChannel with backpressure & SHA-256 verification, pure-Go RFC 8291/8292 Web Push for pending Decisions with SSRF IP blocking, local-only `/api/local/p2p/*` routes (404 on `APIHandler()`, 403 on P2P `rpc`), and `jokateko p2p <status|code|rotate>` + `serve -p2p`.
- Shared UI & Hosted Vite PWA (`web/packages/ui`, `web/apps/pwa`): Local-only P2P QR/rotation modal, "Through the Glass" logo & Kanban-stripe glass PWA icons, Vite + `@solidjs/compiler` + `vite-plugin-pwa` (`registerType: 'prompt'`), startup + hourly + visibility-resume update top bar (`Update available - Reload to update`), custom `sw.ts` with `/install.sh` + `/jokateko/` bypass, `/__p2p/media/{id}` Range proxy (strict MIME allowlist + `nosniff` + `sandbox` CSP), production PWA CSP + `no-referrer`, Web Push opt-in & click handling, updated `.github/workflows/pages.yml`, and regenerated `.github/assets/cover.jpg`.
- Verification: `just lint test`, `just ui-gate` (154/154 unit tests), `just e2e-test` (98/98 Playwright + WCAG A/AA), `just cross-compile` (all 5 targets), `just install`, `jokateko parse`, and `security-reviewer` Sign-off: YES (0 third-party Go vulns, 0 `pnpm audit` vulns).

## Completion Summary
- **Completed At:** 2026-12-18T07:03:33Z

### What Was Done
Added pure-Go internal/p2p (pion/webrtc/v4, AES-256-GCM blind relay envelopes, DTLS-bound mutual HMAC auth, host-cached 43-char auth codes with local-only rotation, pure-Go RFC 8291/8292 Web Push, read-only 32 KiB media streaming, and jokateko signal relay), enabled [p2p] by default with config/CLI opt-out, built the standalone Vite PWA in web/apps/pwa with custom Service Worker, UpdateTopBar, redesigned landing page, constant-height Workspace Views, and Auth-Code-only Remote Connect modal, updated cover.jpg and GitHub Pages workflow, and passed Go tests, ui-gate, 98 Playwright E2E/axe tests, and security review.

### Why / Rationale
Enables remote browser and mobile access to local Jokateko daemons with zero plaintext data passing through third-party servers, while keeping the embedded daemon UI strictly non-PWA and maintaining a zero-CGO single-binary distribution.
