+++
title = 'P2P Authentication and Credential Rotation'
tier = 2
tags = ['auth', 'backend', 'frontend', 'security']
summary = 'Authentication model for remote WebRTC P2P access: host-cached 32+ character random code, DTLS-bound mutual handshake, and local-only rotation via CLI, local HTTP GUI, and loopback-only API.'
+++

# P2P Authentication and Credential Rotation

Remote access from the hosted PWA (`jokateko.dev/`) to a local `jokateko serve` daemon uses opt-in WebRTC P2P (`[p2p] enabled = false` by default). Local HTTP access remains unauthenticated and protected by loopback binding, Host validation, Cross-Origin protection, and CSP.

## Core invariants

1. **Minimum 32-character cryptographically random code.** The daemon generates the authentication code from `crypto/rand` (256 bits encoded as 43 URL-safe base64url characters without padding). Any stored or supplied code shorter than 32 characters is rejected.
2. **Host-local storage only (never in `.jokateko/`).** The authentication code, VAPID keys, and peer state live under `os.UserConfigDir()/jokateko/` with `0700` directory permissions and `0600` file permissions, written atomically (temp file + `fsync` + `chmod` + `rename`). Secrets must never be written inside `.jokateko/` or committed to Git.
3. **Local-only inspection and rotation.** Viewing or rotating the authentication code is strictly limited to local host surfaces:
   - **CLI command:** Dedicated rotation command (and planned interactive daemon CLI keyboard action).
   - **Local HTTP GUI button:** Rendered only when the UI runs in local `live` HTTP mode. Hidden in `p2p`, `static`, and `client` modes.
   - **Local-only HTTP API:** Mounted only on the local HTTP `ServeMux`. Never mounted on `(*Server).APIHandler()`, so remote P2P DataChannels cannot access or rotate credentials.
4. **DTLS-bound mutual authentication.** WebRTC encrypts all DataChannel frames with DTLS. Before the daemon dispatches any `rpc` or `media` request, both endpoints complete a mutual HMAC-SHA256 challenge-response handshake bound to both local and remote DTLS certificate fingerprints and fresh random nonces. Verification uses constant-time `hmac.Equal`.
5. **Blind signaling.** The plaintext authentication code is never sent to a signaling relay. Signaling room identifiers and optional SDP envelope encryption keys are derived with domain-separated HKDF-SHA256 from the authentication code.
6. **Fail closed.** Unauthenticated DataChannel messages immediately close the channel and PeerConnection. Repeated authentication failures are rate-limited.

## Trust boundary

```mermaid
flowchart LR
    subgraph Local["Daemon host (trusted local boundary)"]
        CLI["CLI rotate / keyboard action"]
        GUI["Local HTTP UI button"]
        LAPI["Local-only HTTP API"]
        CACHE["Host cache (0600)<br/>UserConfigDir/jokateko/"]
        AUTH["internal/p2p Auth Manager"]
        APIH["Server.APIHandler()"]
    end

    subgraph Remote["Remote PWA (jokateko.dev/)"]
        PWA["PWA WebRtcTransport"]
    end

    CLI --> AUTH
    GUI --> LAPI --> AUTH
    AUTH <--> CACHE
    PWA <-->|"WebRTC DTLS +<br/>DTLS-bound HMAC handshake"| AUTH
    AUTH -->|"Authenticated rpc only"| APIH
```

## Sharp-edge rules

- Never log the full authentication code to stderr or debug logs unless explicitly requested by a local user command.
- Never allow an empty code or configuration flag to disable P2P authentication.
- Never mount local credential endpoints on `APIHandler()` or proxy them over the `rpc` DataChannel.
