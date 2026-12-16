+++
title = 'Implement Decisions and streaming media storage'
status = 'backlog'
priority = 'high'
milestone = '261216-decisions-pwa'
tags = ['api', 'backend', 'feature', 'frontend', 'security']
summary = 'Add async human-in-the-loop Decisions (text, active Mermaid, image, video) with internal/media streaming storage, HTTP Range endpoints, MCP tools, and shared UI views.'
dependencies = ['261216-restructure-workspace-and-extract-transp']
created_at = '2026-12-16T11:06:28Z'
changed_at = '2026-12-16T11:06:28Z'
+++

## Specification
Implement async human-in-the-loop Decisions and binary media streaming on branch `decisions` (branched from `decisions-and-pwa`, built before `pwa`). Introduce zero new Go or npm dependencies.

### 1. Decisions entity and media storage
- Add `.jokateko/decisions/YYMMDD-slug.md` (configurable via `[paths] decisions`) with TOML frontmatter (`title`, `status`: `pending|answered|dismissed`, `priority`, `task`, `milestone`, `tags`, `summary`, `asked_by`, `options`, `accepted_answer_types`, `question_media`, `answer_media`, `created_at`, `changed_at`, `answered_at`) and `## Question` / `## Answer` Markdown body sections.
- Add SQLite `decisions` table, `'decision'` tag support in `entity_tags`, and FTS5 indexing in `internal/store`.
- Add `internal/media` package managing `.jokateko/media/` (configurable via `[paths] media` and `[media]` limits): strict safe media IDs, magic-byte MIME allowlist (`image/png`, `image/jpeg`, `image/webp`, `image/gif`, `video/mp4`, `video/webm`; reject `image/svg+xml` and `text/html`), configurable max image/video byte limits, streaming atomic write with SHA-256 checksum, and `OpenRange` (`io.ReadSeekCloser`).

### 2. REST API, streaming HTTP media, CSP, and MCP tools
- Add Decision endpoints (`GET/POST /api/decisions`, `GET/PUT/DELETE /api/decisions/{id}`, `POST /api/decisions/{id}/answer`, `POST /api/decisions/{id}/dismiss`) and SSE events (`decision.created|updated|deleted`).
- Add streaming media endpoints: `POST /api/media` (dedicated binary upload limit and middleware carve-out while preserving `CrossOriginProtection` and Host check) and `GET /api/media/{id}` served via `http.ServeContent` (`206 Partial Content` Range seeking, `ETag`, `Cache-Control: immutable`, `X-Content-Type-Options: nosniff`).
- Update `internal/config/default.toml` and `internal/csp` with `media-src 'self' blob:` and `img-src 'self' data: blob:`.
- Add MCP tools in `internal/mcp/tools_decision.go`: `ask_decision` (accepts workspace-local `media_paths` to avoid huge base64 JSON payloads), `list_decisions`, `get_decision`, `dismiss_decision`, `delete_decision`; expose `pending_decisions` count in `get_board_state`.

### 3. Shared Web UI (`@jokateko/ui`)
- Add top-level `Decisions` view (`#decisions`, `#decision/<id>`) with live pending count badge, plus linked decisions inside `TaskDetailModal`.
- Support all 4 question and answer types: `text` (safe Markdown), `mermaid` (only when Mermaid is active; graceful code fallback and hidden Mermaid composer when inactive), `image` (gallery + `<dialog>` lightbox), and `video` (`<video controls preload="metadata">` with Range seeking).
- Answer composer supports optional quick-select `options`, Markdown text, Mermaid live preview (when active), image/video drag-and-drop / picker / clipboard paste / mobile capture, and streaming upload progress with cancel via `JokatekoTransport`.

## Acceptance Criteria
- [ ] Decisions entity parses, validates (`jokateko parse`), indexes in SQLite + FTS5, and broadcasts SSE events
- [ ] `internal/media` validates magic-byte MIME allowlist (blocking SVG/HTML), enforces byte caps, writes atomically with SHA-256, and serves HTTP Range (`206 Partial Content`)
- [ ] MCP tools (`ask_decision`, `list_decisions`, `get_decision`, `dismiss_decision`, `delete_decision`) and `get_board_state` pending count work end-to-end
- [ ] Shared UI renders and composes `text`, `mermaid` (when active), `image`, and `video` questions and answers through `JokatekoTransport`
- [ ] Go unit/fuzz tests, Web unit tests, Playwright E2E tests (including HTTP 206 video playback), and security review pass
