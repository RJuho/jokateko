+++
title = 'Go packages and data flow'
tier = 2
tags = ['backend']
summary = 'Responsibilities and boundaries of the cmd/ and internal/ Go packages, the three data-flow pipelines (file ingest, UI mutation, MCP), and the concurrency rules that keep files, index and clients consistent.'
+++

# Go packages and data flow

Module `github.com/RJuho/jokateko`, Go 1.27+, `CGO_ENABLED=0`. All library code is in `internal/`, so nothing is importable from outside. Tests sit next to the code as `*_test.go`. The cross-package chaos test is in `tests/chaos/`.

## Packages

| Package | Owns | Must not |
|---|---|---|
| `cmd/jokateko` | CLI dispatch (`flag.FlagSet`, no CLI library): `serve`, `mcp`, `parse`/`lint`, `build`, `init`, `version`, `about`, `licenses`, `help`. Wires packages together (`/api/mcp` and `jokateko mcp` only when `[mcp] enabled`). `SIGINT`/`SIGTERM` cancel the root context for graceful shutdown | contain business rules |
| `cmd/gentypes` | Generates `web/packages/ui/src/types/generated.ts` from `internal/model`. `web/packages/ui/src/types/drift.ts` compares it with the Valibot schemas at type level | |
| `cmd/genlicenses` | Generates `internal/version/licenses.json` and `web/packages/ui/src/data/licenses.json` from `go.mod` and embedded workspace npm manifests | |
| `internal/config` | Embedded `default.toml`, overlay merge with the project `config.toml`, `init` template, `CFG-*`/`TAG-*` validation, resolved paths (`config.Dirs`), `[media]` settings and `agent_guidance` | |
| `internal/model` | Domain types (Task, Milestone, Strategy, GlossaryTerm, Decision, MediaDescriptor, BoardState, Snapshot, search, sort), frontmatter structs, milestone progress and auto-archive | do I/O |
| `internal/media` | Half-duplex read-only media engine: strict default project-folder allow list, opt-in `allowed_source_dirs` and bidirectional Git worktree discovery, `os.OpenRoot` symlink containment, FIFO pre-open checks, magic-byte MIME verification (blocking SVG/HTML), per-kind byte caps, and optional repo copy | serve unreferenced paths or accept browser uploads |
| `internal/parser` | Split and decode `+++` TOML frontmatter, goldmark Markdown (safe mode: raw HTML escaped, dangerous URLs dropped), checklist parsing, `## Completion Summary`, `## Notes`, and Decision `## Question`/`## Answer` section parsing | emit raw HTML from bodies |
| `internal/store` | In-memory SQLite (`modernc.org/sqlite`), DDL in `schema.sql`, sqlc queries, `decision_links`, FTS5 search, board aggregation, and bounded in-memory `change_log` + `change_cursors` | be the source of truth |
| `internal/watcher` | `fsnotify` on the five entity dirs (tasks, milestones, strategies, glossary, decisions — excluding optional binary media), 50 ms debounce, editor-artifact filter, ingest pipeline (`Initial` flag distinguishing startup scan from live `OriginFS` edits) | write files |
| `internal/writer` | Atomic writes: temp file `.<name>.*.tmp` in the same dir → `fsync` → `chmod` → `rename`, plus a suppression cache so self-writes are not re-ingested | |
| `internal/validator` | Whole-project lint for `jokateko parse`: rules (`CFG-*`, `TAG-*`, `TSK-*`, `MLS-*`, `STR-*`, `GLS-*`, `DEC-*`), DFS cycle detection, diagnostics | mutate |
| `internal/service` | **The only mutation path**, shared by REST and MCP: ID validation and allocation, origin attribution (`OriginUI`/`OriginMCP`/`OriginFS`) feeding `change_log`, write-path guards mirroring `parse`, `force` deletes cleaning up references (including Decision cross-links), atomic write → re-index → notify | |
| `internal/server` | `net/http` mux: REST, read-only `GET /api/media/{id}` Range streaming, transport-neutral `APIHandler()`, `SSEHub` (`ServeHTTP` + `Subscribe()`), `/api/mcp` Streamable HTTP, embedded UI and Mermaid assets, security middleware (`OriginUI` tagging) | write files directly |
| `internal/mcp` | MCP server (official go-sdk): tools, resources, prompt, config-driven server instructions + `[media] agent_guidance`, `originAndUnreadMiddleware` (`OriginMCP` tagging + 1-line unread notice) | write files directly |
| `internal/proxy` | `jokateko mcp`: stdio ↔ daemon bridge with live failover to an in-process standalone server (recording live `OriginFS` changes) | |
| `internal/csp` | The Content-Security-Policy string (`csp.Build`) from `[server.security.csp]` (including `img-src` and `media-src`) plus inline script/style hashes, shared by server header and export meta tag | |
| `internal/exporter` | `jokateko build`: snapshot JSON (including read-only Decisions with `Available = false` and zero embedded binary/base64 media), Mermaid mode and CSP `<meta http-equiv>` injected into embedded `index.html` | |
| `internal/version` | Link-time version/commit/date, license data | |
| `web` (`embed.go`) | `//go:embed` of `web/apps/embedded/dist` (asserted strictly non-PWA) | |

Guards that should apply to every client belong in `service`, not in `mcp` or `server`. Nothing written through the service should fail `jokateko parse`; when you add a `parse` rule, add the matching service guard (see *Validation rules and parse output*).

## Pipelines

### 1. File ingest (external edits, `git pull`, branch switch)

```mermaid
flowchart LR
    E["file event"] --> W["watcher<br/>50 ms debounce,<br/>skip *~ .swp .DS_Store, .md/.toml only"]
    W --> S{"suppressed<br/>self-write?"}
    S -- yes --> X["drop"]
    S -- no --> P["parser"] --> DB["store upsert / delete<br/>+ live OriginFS change_log"]
    DB --> B["serve: SSE &lt;type&gt;.updated / .deleted<br/>with the freshly indexed entity"]
```

Only the five Markdown entity directories are watched (never binary media). **`config.toml` is read once at startup**, so restart `serve` (or `mcp`) after changing it. Startup scan (`ProcessAll`) sets `Initial: true` so it never emits false unread human-change entries.

### 2. Web UI mutation

Browser → REST handler (`OriginUI`) → `service` (validate, take the mutation lock) → `writer` (atomic write, recorded in the suppression cache) → `store` re-index + `change_log` record → SSE `<type>.created|updated|deleted` with the full entity. The watcher then sees the write but suppresses it, because content matches the recorded write within the TTL (3 s in `serve`, 1 s in standalone `mcp`).

### 3. MCP agent

Agent → stdio → `jokateko mcp` → either the daemon's `/api/mcp` (proxy mode) or an in-process server with its own store and watcher (standalone mode). Middleware tags `OriginMCP` (so agent writes never echo into `change_log`) and appends a compact 1-line unread notice on successful tool calls whenever unconsumed `answered` Decisions or unread human changes exist.

## Concurrency rules

1. `service` serializes all mutations with one `sync.Mutex`, so concurrent REST and MCP read-modify-write cycles cannot lose updates. A forced delete rewrites the referencing files under the same lock.
2. `store` guards the SQLite handle with a `sync.RWMutex`. Readers never see a half-applied batch.
3. Files are never written partially: temp file + `fsync` + `rename` in the same directory.
4. Echo prevention is content-based. The suppression cache stores what was written, so a different external edit made within the TTL is still ingested.
5. SSE fan-out never blocks a mutation: `Broadcast` and per-client sends drop the event when buffers are full. A `ping` is sent every 15 s.
