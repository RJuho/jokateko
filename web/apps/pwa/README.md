# @jokateko/pwa (Phase 3 Scaffold)

This directory holds the planned hosted Progressive Web App for `jokateko.dev/`, deployed on GitHub Pages.

## Scope for Phase 3

- Build the standalone PWA shell with Vite and `@jokateko/ui`.
- Provide an index welcome and landing screen with a Scan QR or Enter pairing code entry point to pair with a local Jokateko daemon.
- Connect to the local daemon through a WebRTC P2P implementation of `JokatekoTransport`.
- Add the Web App Manifest and Service Worker here only, and bypass `/install.sh` and `/jokateko/` in the Service Worker so existing site paths stay intact.
- Do not add PWA assets to `web/apps/embedded/`.
- Keep this directory dependency-free until Phase 3 begins.
