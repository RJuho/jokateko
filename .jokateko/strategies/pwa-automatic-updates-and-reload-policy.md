+++
title = 'PWA Automatic Updates and Reload Policy'
tier = 2
tags = ['frontend', 'ui']
summary = 'Update lifecycle for the hosted Vite PWA at jokateko.dev/: check on startup and every 1 hour, prompt with a full-width top bar, and reload only on user confirmation.'
+++

# PWA Automatic Updates and Reload Policy

The hosted Progressive Web App (`web/apps/pwa`, deployed to `jokateko.dev/`) uses `vite-plugin-pwa` in `injectManifest` mode with explicit user-confirmed reloads.

## Core invariants

1. **Hosted PWA only.** Service Worker registration, Web App Manifest, and update prompts exist only in `web/apps/pwa`. The embedded daemon bundle (`web/apps/embedded`) must never include a Service Worker or manifest (verified by `web/embed_test.go`).
2. **Update by reload (never silent mid-edit reload).** Configure `registerType: "prompt"`. The custom Service Worker (`sw.ts`) must not call `self.skipWaiting()` unconditionally during `install`. It remains in the `waiting` state until the user confirms reload, so unsaved task edits or Decision comments are preserved.
3. **Deterministic check cadence.**
   - Check immediately after Service Worker registration when the PWA starts.
   - Schedule a periodic `registration.update()` check every **1 hour** (`3_600_000 ms`).
   - When the tab becomes visible again (`visibilitychange`), trigger an update check if at least 1 hour has passed since the last check (covers suspended mobile tabs).
4. **Full-width top bar UI.** When a waiting Service Worker is detected, render a whole-page-width top bar across the very top of the viewport (above the header, flush full width, Swiss Grid sharp geometry with bottom `--b` hairline) displaying: `Update available - Reload to update`.
   - Clicking the bar posts `{ type: "SKIP_WAITING" }` to the waiting worker.
   - On `navigator.serviceWorker` `controllerchange`, reload the window once (guarded against reload loops).
5. **Strict route exclusions.** The Service Worker precaches only the PWA shell assets and excludes `^/install\.sh$` and `^/jokateko(/|$)` from navigation fallback and fetch interception, keeping the installer script and static exported board untouched.

## Update flow

```mermaid
sequenceDiagram
    participant App as PWA Shell
    participant SWReg as SW Registration
    participant NewSW as Waiting SW

    App->>SWReg: Register SW + immediate update()
    loop Every 1 hour (or on visibility resume >= 1h)
        App->>SWReg: registration.update()
    end
    SWReg-->>NewSW: New bundle fetched & installed (waiting)
    SWReg-->>App: updatefound / waiting worker detected
    App->>App: Show full-width topbar<br/>"Update available - Reload to update"
    Note over App: User clicks topbar
    App->>NewSW: postMessage({ type: "SKIP_WAITING" })
    NewSW->>NewSW: self.skipWaiting()
    SWReg-->>App: controllerchange
    App->>App: window.location.reload()
```
