# @jokateko/pwa

Hosted Progressive Web App for `jokateko.dev/`, deployed to GitHub Pages and never embedded in the Go binary.

## Architecture

- **Build:** Vite + lightweight `@solidjs/compiler` Vite plugin (zero Babel) + `vite-plugin-pwa` (`strategies: 'injectManifest'`, `registerType: 'prompt'`).
- **Transport:** `WebRtcTransport` (`src/transport/webrtcTransport.ts`) implementing `JokatekoTransport` (`mode: 'p2p'`) with blind HTTP/SSE signaling relay, DTLS-bound mutual HMAC-SHA256 handshake (`src/transport/crypto.ts`), ordered `rpc` JSON frames + live SSE forwarding, and read-only chunked `media` DataChannel streaming.
- **Service Worker (`src/sw.ts`):**
  - Precaches the PWA shell and strictly excludes `/install.sh` and `/jokateko/*`.
  - Proxies `GET /__p2p/media/{id}` (including HTTP `Range` headers) via `MessageChannel` to the active PWA window client so `<img>` and seeking `<video>` stream over WebRTC.
  - Handles encrypted RFC 8291/8292 Web Push notifications for pending Decisions.
  - Enforces user-confirmed reloads (`Update available - Reload to update` top bar) with startup, 1-hour periodic, and visibility-resume update checks.

## Commands

Run from repository root via `just`:

- `just pwa-dev` — Start Vite dev server
- `just pwa-preview` — Build and preview the PWA alongside a local blind signaling relay
- `just pwa-build` — Build production PWA bundle into `web/apps/pwa/dist/`
- `just ui-gate` — Run typecheck, unit tests, Biome check, embedded bundle, and PWA build
