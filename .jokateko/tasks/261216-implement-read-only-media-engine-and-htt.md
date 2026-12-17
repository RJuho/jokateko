+++
title = 'Implement read-only media engine and HTTP Range API'
status = 'done'
priority = 'high'
milestone = '261216-decisions-pwa'
tags = ['api', 'backend', 'feature', 'security']
summary = 'Implemented half-duplex read-only internal/media engine and GET /api/media/{id} HTTP 206 Range endpoint with zero security findings.'
dependencies = ['261216-add-config-csp-and-paths-for-decisions-a']
created_at = '2026-12-16T16:40:30Z'
changed_at = '2026-12-17T08:42:21Z'
+++

## Specification
Implement the half-duplex (read-only) binary media engine in `internal/media` and the HTTP Range endpoint `GET /api/media/{id}` with zero new dependencies. Jokateko serves media only; there is no browser upload endpoint (`POST /api/media` does not exist).

### 1. Media model (`internal/model/media.go`)
- Add `MediaKind` (`image`, `video`), `VideoPlayType` (`normal`, `autoplay-loop`), and `MediaDescriptor` (`ID`, `Kind`, `MIME`, `Filename`, `Size`, `SHA256`, `Alt`, `PlayType`, optional project-relative `SourcePath`, and runtime-only `Available bool` with `toml:"-"`).

### 2. Read-only Media engine (`internal/media/`)
- **Strict read allow list (`allowlist.go`):**
  - Default allow list contains **only** the daemon's project folder (`workspaceDir`, symlink-resolved via `filepath.EvalSymlinks`).
  - Appends configured `[media] allowed_source_dirs` (relative paths resolved against `workspaceDir`).
  - Only when `[media] allow_git_worktrees = true`: discovers main repo root and linked Git worktrees in pure Go from `<git-common-dir>/worktrees/*/gitdir` (handling both daemon-in-main-repo and daemon-in-linked-worktree).
- **Safe IDs (`id.go`):** `ValidateID` enforces `^[a-z0-9][a-z0-9-]{0,80}\.[a-z0-9]{2,5}$`; generated IDs use `<yymmdd>-<16-hex-sha256>.<canonical-ext>`.
- **Magic-byte MIME inspection (`sniff.go`):** validates PNG, JPEG, GIF, WebP, MP4 (`ftyp`), and WebM (`0x1A 0x45 0xDF 0xA3`) headers; hard-rejects `image/svg+xml`, `text/html`, and any MIME outside `[media] allowed_mime_types`.
- **Allow-listed local file attachment (`AttachLocalFile(ctx, rawPath, alt, playType)`):**
  - Verifies path containment inside the active allow list after symlink resolution, rejects directories/special files, checks magic-byte MIME and per-kind byte cap (`max_image_bytes` / `max_video_bytes`), and streams SHA-256 without loading the file into RAM.
  - When `[paths] media == ""` (default): in-workspace files store clean project-relative `SourcePath` (zero copies); opt-in external/worktree files register in an in-memory map (`id -> absPath`, zero repo/cache writes, zero absolute path leaks to Git).
  - When `[paths] media != ""` (opt-in repo folder): lazily creates `dirs.Media` and writes an atomic copy (`fsync` + `os.Rename`) to `dirs.Media/<id>`.
- **Availability and open (`ResolveAvailability(desc)`, `Open(desc)`):**
  - Resolves via `os.OpenRoot` in order: opt-in `dirs.Media`, project-relative `SourcePath` in `workspaceDir`, or in-memory allow-list mapping (re-verified against allow list + regular file check). Re-validates magic-byte MIME on open; returns `ErrNotFound` when absent.

### 3. HTTP Range endpoint (`internal/server/handlers_media.go`, `server.go`)
- Register `GET /api/media/{id}` in `registerAPIRoutes` (available on both `Handler()` and `APIHandler()`).
- Keep strict JSON-only `POST`/`PUT` and 1 MiB body limit untouched across the entire REST API.
- Only serve media IDs referenced by indexed Decisions (or registered via a lookup callback/resolver), preventing arbitrary probing of unreferenced workspace files.
- Serve with `http.ServeContent` (`206 Partial Content` Range seeking, `304 Not Modified`, `ETag`, `Cache-Control: public, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`). Return clean `404` JSON (`code: "media_missing"`) when missing.

## Acceptance Criteria
- [x] `internal/model/media.go` defines `MediaKind`, `VideoPlayType`, and `MediaDescriptor` (with `toml:"-"` on `Available`)
- [x] `internal/media` enforces default project-folder-only allow list, opt-in `allowed_source_dirs`, opt-in `allow_git_worktrees`, symlink containment, magic-byte MIME validation (blocking SVG/HTML), and per-kind byte caps
- [x] `GET /api/media/{id}` serves `206 Partial Content` byte ranges with `ETag` and `nosniff`, and returns clean `404` when media is missing or unreferenced
- [x] No `POST /api/media` route exists and existing JSON-only `POST`/`PUT` middleware stays intact
- [x] Go unit, security, and fuzz tests in `internal/media` and `internal/server` pass (`just lint test` and `security-reviewer` clean)

## Completion Summary
- **Completed At:** 2026-12-17T08:42:21Z

### What Was Done
Added internal/model/media.go, internal/media (allow list, bidirectional Git worktree discovery, os.OpenRoot containment, FIFO pre-open guard, magic-byte MIME sniffing, byte caps, fuzz tests), and internal/server/handlers_media.go (GET /api/media/{id} only, 206 Range, ETag, nosniff, private immutable Cache-Control, same-origin CORP) in commit 795eb8e.

### Why / Rationale
Isolates security-critical binary file verification and HTTP Range video/image serving with strict project-folder-only defaults and no browser upload surface.
