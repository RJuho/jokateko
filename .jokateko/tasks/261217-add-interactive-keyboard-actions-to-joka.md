+++
title = 'Add interactive keyboard actions to jokateko serve daemon CLI'
status = 'backlog'
priority = 'medium'
milestone = '261216-decisions-pwa'
tags = ['backend', 'cli', 'feature', 'security', 'testing']
summary = 'Add pure-Go, TTY-aware interactive keyboard shortcuts (help, open browser, status, copy, P2P pairing/QR/rotation, graceful quit) to jokateko serve with automatic non-TTY degradation and zero breaking changes to stdout parsing or signal shutdown.'
created_at = '2026-12-17T09:11:45Z'
changed_at = '2026-12-17T09:26:41Z'
+++

## Specification
Add pure-Go (`CGO_ENABLED=0`), TTY-aware interactive keyboard shortcuts to `jokateko serve`, wire `[server] open_browser` safely on startup, preserve exact startup stdout (`Jokateko daemon active: http://...`), and degrade cleanly with zero output or terminal changes when stdin is not a TTY.

### Design Decisions
1. **Append-only plain output (no full-screen TUI):** Print compact plain-text blocks to `stdout` so startup URLs and logs stay visible in scrollback without TUI dependencies.
2. **CBreak mode instead of `MakeRaw` (approved via Decision `261217-daemon-cli-keyboard-actions-tty-input-mo`):** Promote already-present `golang.org/x/sys` (`v0.49.0`) from indirect to direct `require` in `go.mod` (regenerating `licenses.json` via `just generate`). Disable only canonical line buffering and echo (`ICANON | ECHO` on Unix; `ENABLE_LINE_INPUT | ENABLE_ECHO_INPUT` on Windows) while keeping `ISIG` / `ENABLE_PROCESSED_INPUT` and `OPOST` (`ONLCR`) enabled, so kernel `Ctrl+C` and standard `\n` line endings continue working.
3. **Zero-dependency in-house QR encoder (approved via Decision `261217-daemon-cli-keyboard-actions-tty-input-mo`):** Implement a compact pure-Go byte-mode QR encoder (~300 LOC) with golden test vectors and a Unicode half-block (`▀`, `▄`, `█`, ` `) terminal renderer for `p`.
4. **Decoupled optional `P2PController` interface:** `internal/servecli` defines a narrow optional `P2PController` interface (`nil` when `[p2p] enabled = false` or not wired). P2P shortcuts (`p`, `r`) stay hidden when disabled and activate automatically when `internal/p2p` is wired. Rotation (`r`) follows strategy `p2p-authentication-and-credential-rotati` and Decision `261217-p2p-auth-code-rotation-and-peer-session` (rotates auth code and disconnects/invalidates active sessions).
5. **Safe `[server] open_browser` startup wiring:** Wire the existing `cfg.Server.OpenBrowser` flag in `cmd/jokateko/serve.go` using the same non-blocking `openBrowser` helper (normalizing `0.0.0.0`/`::` to `127.0.0.1`). If no browser or OS opener is available (headless server, SSH, Docker `FROM scratch`), log a non-fatal warning to `stderr` and keep the daemon running normally — never crash `serve`.
6. **Explicit `stdin` injection for tests:** Pass `stdin io.Reader` into `runServe(...)`; `run(...)` passes `nil` `stdin` so `go test` inside a developer terminal never mutates the developer's TTY.

### CLI Flag & TTY Gate
- Add `-no-interactive` (`bool`, default `false`) to `jokateko serve`.
- Keep the first two startup stdout lines unchanged (`Jokateko daemon active: http://...` and `Serving project ...`).
- Activate interactive mode only when `!noInteractive` and `stdin` is a verified TTY (`os.ModeCharDevice` + `TIOCGWINSZ` on Unix; `GetConsoleMode` on Windows). Print one hint line: `Interactive mode: press h for keyboard shortcuts, q to quit.`

### Keyboard Shortcuts
Filter ANSI escape sequences (`ESC [ ...`, `ESC O ...`) so arrow/function keys never trigger actions:
- `h` or `?` — Print active keyboard shortcuts (omits P2P keys when disabled).
- `o` — Open local Web UI URL in the default browser (normalizing `0.0.0.0`/`::`/empty host to `127.0.0.1`, non-blocking, clean warning fallback in headless/Docker environments — never crashes daemon).
- `s` — Print concise daemon status: project, workspace, local URL, uptime, MCP state, SSE client count, task/pending-decision counts, and (when P2P enabled) signaling state and connected peer count (**never prints the raw auth code**).
- `c` — Copy active P2P auth/pairing code (when P2P enabled) or local Web UI URL to clipboard with a 2 s timeout and headless fallback.
- `p` *(P2P only)* — Print active P2P pairing code, URI, and compact Unicode half-block QR code (`▀`, `▄`, `█`, ` `) with plain-text fallback underneath.
- `r` *(P2P only)* — Atomically rotate the P2P auth code via `P2PController` and print the new code (never printing the old code).
- `q` / `Ctrl+C` / `Ctrl+D` — Trigger unified graceful shutdown via `runCtx` cancellation, restoring terminal mode cleanly before printing shutdown output.

### Package & File Plan
- `internal/server/sse.go`: add `ClientCount() int`.
- `internal/server/server.go`: add `StartTime() time.Time`.
- `internal/servecli/`: `controller.go`, `escape.go`, `browser.go`, `clipboard.go`, `qr.go`, `tty_linux.go`, `tty_darwin.go`, `tty_windows.go`, `tty_other.go`, plus unit tests (`*_test.go`).
- `cmd/jokateko/main.go`, `cmd/jokateko/serve.go`: wire `stdin` injection, `-no-interactive`, unified `runCtx` shutdown, and safe non-fatal `cfg.Server.OpenBrowser` startup launch.
- `go.mod` / `licenses.json`: promote `golang.org/x/sys` to direct `require` and run `just generate`.
- `README.md` and strategy `go-packages-and-data-flow`: document `-no-interactive`, shortcuts, and `internal/servecli`.

## Acceptance Criteria
- [ ] `internal/servecli` implements TTY detection, cancellable cbreak keyboard reading (`golang.org/x/sys`), ANSI escape-sequence filtering, action dispatch (`h`/`?`, `o`, `s`, `c`, `q`, plus optional `P2PController` actions `p`, `r`), and `sync.Once`/panic-safe terminal restoration
- [ ] `jokateko serve` adds `-no-interactive`, preserves exact startup stdout (`Jokateko daemon active: http://...`), and degrades cleanly with zero extra output or terminal changes when stdin is not a TTY (CI, pipes, Docker non-`-t`, Playwright E2E)
- [ ] `q`, `Ctrl+C`, `SIGINT`, `SIGTERM`, and `-timeout` follow one unified graceful shutdown path that restores terminal state before printing shutdown output and shutting down HTTP/SSE/watcher
- [ ] `[server] open_browser = true` and keyboard shortcut `o` both use the non-blocking browser opener (normalizing `0.0.0.0`/`::` to `127.0.0.1`, no shell invocation) and log a clean warning without crashing the daemon when no browser is available
- [ ] Clipboard copy (`c`) enforces a 2 s timeout, avoids `xclip` pipe hangs, and degrades gracefully when headless
- [ ] Status (`s`) reports daemon/board/SSE (and optional P2P) status without exposing raw secrets; P2P actions (`p`, `r`) render in-house pure-Go half-block QR + plain-text fallback and serialize rotation via `P2PController`
- [ ] Unit tests cover all actions, escape-sequence filtering, non-TTY degradation, headless `open_browser` non-crash behavior, mock `P2PController`, and clean shutdown without touching the test runner's real TTY
- [ ] `CGO_ENABLED=0` cross-compilation succeeds across all 5 release targets (`linux/amd64`, `linux/arm64`, `darwin/amd64`, `darwin/arm64`, `windows/amd64`), `just generate` updates `licenses.json`, and `just lint test` + `just e2e-test` pass
- [ ] `README.md` and strategy `go-packages-and-data-flow` document `internal/servecli`, `-no-interactive`, and the interactive shortcuts
