+++
title = 'Add config, CSP, and paths for Decisions and Media'
status = 'done'
priority = 'high'
milestone = '261216-decisions-pwa'
tags = ['backend', 'feature', 'security']
summary = 'Added [paths] decisions and optional media, [media] settings and config-driven agent_guidance, CSP media-src/img-src updates, CFG-012 validation, and jokateko init scaffolding.'
dependencies = ['261216-restructure-workspace-and-extract-transp']
created_at = '2026-12-16T16:40:18Z'
changed_at = '2026-12-17T08:42:12Z'
+++

## Specification
Add configuration fields, Content-Security-Policy (CSP) directives, validation rules, and `jokateko init` scaffolding for Decisions and read-only Media serving. Introduce zero new dependencies.

### 1. Configuration schema (`internal/config/default.toml`, `config.go`, `load.go`)
- Add `[paths]`:
  - `decisions = ".jokateko/decisions"`
  - `media = ""` (empty by default so binary media stays out of the repository; setting a workspace path opts into storing copies inside the repository)
- Update `[server.security.csp]`:
  - `img_src = ["'self'", "data:", "blob:"]`
  - `media_src = ["'self'", "blob:"]`
- Add `[media]`:
  - `max_image_bytes = 20971520` (20 MiB)
  - `max_video_bytes = 209715200` (200 MiB)
  - `allowed_mime_types = ["image/png", "image/jpeg", "image/webp", "image/gif", "video/mp4", "video/webm"]`
  - `allowed_source_dirs = []` (strict read allow list: default is empty, so only the project folder where the daemon starts is allowed)
  - `allow_git_worktrees = false` (explicit opt-in to allow reading from linked Git worktrees)
  - `missing_media_severity = "ignore"` (`"ignore"`, `"warning"`, or `"error"`)
  - `agent_guidance` (multiline default recommending WebP images with descriptive `alt` text and H.264 `yuv420p` + AAC MP4 with `+faststart` for Safari and HTTP Range streaming; editable in `config.toml`, never hardcoded in Go)
- Add `Decisions` and `Media` to `config.Dirs`: `Dirs.All()` returns markdown entity directories (including `Decisions`, excluding optional binary `Media`); `Dirs.Media` is `""` when `cfg.Paths.Media == ""`.
- Support merging explicit empty string `agent_guidance = ""` and `paths.media = ""` cleanly in `mergeConfig`.

### 2. Validation (`internal/config/validate.go`)
- Extend `CFG-005` workspace containment check to `paths.decisions`, and to `paths.media` when non-empty.
- Add `CFG-012`:
  - `media.max_image_bytes > 0` and `media.max_video_bytes > 0`
  - `media.missing_media_severity` in `{"ignore", "warning", "error"}`
  - `media.allowed_mime_types` non-empty and every entry in the hardcoded safe allowlist (`image/png`, `image/jpeg`, `image/webp`, `image/gif`, `video/mp4`, `video/webm`), rejecting `image/svg+xml` and `text/html` even if explicitly configured.

### 3. CSP builder and `jokateko init` (`internal/csp/csp.go`, `cmd/jokateko/init.go`)
- Emit `media-src` directive in `csp.Build`.
- Create `.jokateko/decisions/` during `jokateko init` (do not create a repo media folder).

## Acceptance Criteria
- [x] `default.toml`, `Config`, `rawConfig`, `mergeConfig`, and `ResolveDirs` support `[paths]` (`decisions`, optional `media`), `[media]`, and `[server.security.csp]` `media_src` + `img_src`
- [x] `config.Validate` enforces `CFG-005` on `paths.decisions` / non-empty `paths.media` and `CFG-012` on `[media]` limits, severity, and safe MIME allowlist (blocking SVG/HTML)
- [x] `csp.Build` emits `media-src` and updated `img-src`
- [x] `jokateko init` creates `.jokateko/decisions/` and generates a valid commented `config.toml`
- [x] Go unit tests in `internal/config`, `internal/csp`, and `cmd/jokateko` pass (`just lint test` and `jokateko parse`)

## Completion Summary
- **Completed At:** 2026-12-17T08:42:12Z

### What Was Done
Updated internal/config/default.toml, config.go, load.go, validate.go (CFG-005 and CFG-012), internal/csp/csp.go (media-src), internal/validator/validator.go (multi-error unwrapping), internal/watcher/ingest.go, and cmd/jokateko/init.go (.jokateko/decisions/), with unit tests in commit c8d7c1d.

### Why / Rationale
Establishes validated workspace paths, safe MIME allowlist defaults, strict project-folder media read boundaries, and editable config-driven media format guidance for downstream Decisions tasks.
