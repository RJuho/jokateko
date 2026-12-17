+++
title = 'Implement Decisions format, entity links, store, validator, and REST API'
status = 'done'
priority = 'high'
milestone = '261216-decisions-pwa'
tags = ['api', 'backend', 'feature']
summary = 'Implemented Decisions Markdown/TOML entity format, unified cross-entity links, SQLite/FTS5 store, watcher, DEC-001..011 validator rules, service mutations, and REST/SSE endpoints.'
dependencies = ['261216-add-config-csp-and-paths-for-decisions-a', '261216-implement-read-only-media-engine-and-htt']
created_at = '2026-12-16T16:40:45Z'
changed_at = '2026-12-17T08:42:34Z'
+++

## Specification
Implement the Decisions entity format (`.jokateko/decisions/YYMMDD-slug.md`), cross-entity links (`tasks`, `milestones`, `strategies`, `glossary`, `decisions`), structured single/multi-select `[[options]]` (with coexisting `recommended` and `current` flags, Markdown/Mermaid descriptions, and per-option media), SQLite + FTS5 store, watcher, `jokateko parse` validator rules, shared service mutations, and REST/SSE API.

### 1. Model & Parser (`internal/model/decision.go`, `internal/parser/decision.go`)
- 4-state `DecisionStatus`: `pending`, `answered`, `resolved`, `dismissed`.
- `SelectionMode`: `none`, `single`, `multi`.
- `DecisionOption`: `ID`, `Label`, `Recommended bool`, `Current bool` ("Already done / Works like this"), `Description`, `DescriptionHTML`, `Media []MediaDescriptor`.
- `Decision` / `DecisionFrontmatter`: `Title`, `Status`, `Priority`, `Summary`, `SelectionMode`, `AskedBy`, `AnsweredBy`, `SelectedOptions []string`, `Options []DecisionOption`, `Tasks`, `Milestones`, `Strategies`, `Glossary`, `Decisions`, computed `LinkedByDecisions []string`, `Tags`, `QuestionMedia []MediaDescriptor`, `CreatedAt`, `ChangedAt`, `AnsweredAt`, `ResolvedAt`, `Question`, `QuestionHTML`, `Answer`, `AnswerHTML`.
- Parse/format `+++` TOML frontmatter with managed `## Question` and `## Answer` H2 sections; render safe HTML via goldmark for `QuestionHTML`, `AnswerHTML`, and every `Options[i].DescriptionHTML`.

### 2. SQLite Store & Watcher (`internal/store/`, `internal/watcher/`, `cmd/jokateko/serve.go`)
- Add `decisions` table and `decision_links(decision_id, target_type, target_id)` join table (`target_type IN ('task', 'milestone', 'strategy', 'glossary', 'decision')`) with reverse-lookup index on `(target_type, target_id)`.
- Index Decisions in `entity_tags` (`'decision'`) and `fts_entities` (title, summary, question, answer, option labels/descriptions).
- Run `just generate` (`sqlc` + `cmd/gentypes`).
- Watch `dirs.Decisions`, ingest/delete Decisions, and broadcast `decision.updated` / `decision.deleted`.

### 3. Validator (`internal/validator/`) & Service (`internal/service/`)
- Add `DEC-001`..`DEC-011` in `jokateko parse`:
  - `DEC-001` (warning): `YYMMDD-slug.md` filename convention
  - `DEC-002` (error): valid `+++` TOML frontmatter
  - `DEC-003` (error): required `title` and `summary`
  - `DEC-004` (error): valid `status` (`pending`, `answered`, `resolved`, `dismissed`)
  - `DEC-005` (warning): valid `priority` if set
  - `DEC-006` (error): every referenced ID in `tasks`, `milestones`, `strategies`, `glossary`, and `decisions` exists and does not self-reference
  - `DEC-007` (error): with `tags.enforce_allowed`, every tag is allowed
  - `DEC-008` (error): valid `selection_mode`, unique non-empty `options[*].id` & `options[*].label`, valid `selected_options` (defined IDs, no duplicates, `<= 1` when `single`, empty when `none`)
  - `DEC-009` (error for invalid media ID, unsafe `source_path`, or invalid `play_type` across `question_media` and `options[*].media`; missing file check governed by `[media] missing_media_severity`)
  - `DEC-010` (warning): `answered`/`resolved` decision has non-empty `selected_options` or `## Answer` comment
  - `DEC-011` (warning): every media item in `question_media` and `options[*].media` has non-empty `alt` text.
- Implement `CreateDecision`, `UpdateDecision`, `AnswerDecision`, `UpdateDecisionStatus`, and `DeleteDecision` in `internal/service/decisions.go` with matching write-path guards.
- Enforce referential integrity on `DeleteTask`, `DeleteMilestone`, `DeleteStrategy`, `DeleteGlossaryTerm`, and `DeleteDecision` (reject when referenced by a Decision unless `force: true`, which removes the dangling link atomically and broadcasts `decision.updated`).

### 4. REST API & SSE (`internal/server/handlers_decisions.go`, `server.go`)
- Register on `registerAPIRoutes` (both `Handler()` and `APIHandler()`): `GET /api/decisions` (filterable by `status`, `task`, `milestone`, `strategy`, `glossary`, `decision`, `tag`, `priority`), `GET /api/decisions/{id}`, `POST /api/decisions`, `PUT /api/decisions/{id}`, `POST /api/decisions/{id}/answer`, `PUT /api/decisions/{id}/status`, `DELETE /api/decisions/{id}`.
- Populate runtime `Available` on all `question_media` and `options[*].media`, and wire `GET /api/media/{id}` lookup to resolve media referenced by indexed Decisions.

## Acceptance Criteria
- [x] Decisions parse, format, index in SQLite + `decision_links` + FTS5, and sync through the watcher
- [x] `jokateko parse` enforces `DEC-001`..`DEC-011` and reports Decisions count in healthy output
- [x] `internal/service` write-path guards match `jokateko parse`, and `force: true` deletes clean up Decision cross-links cleanly
- [x] REST endpoints and SSE events (`decision.created|updated|deleted`) work on both `Handler()` and `APIHandler()`, with runtime media `available` populated
- [x] `just generate` and `just lint test` pass with unit and parser fuzz tests

## Completion Summary
- **Completed At:** 2026-12-17T08:42:34Z

### What Was Done
Added internal/model/decision.go, internal/parser/decision.go, internal/store/decisions.go (decisions + decision_links + FTS5 + tags), watcher ingestion, DEC-001..DEC-011 validator checks, service CRUD/answer/status/force-delete link cleanup, gentypes unions, and /api/decisions REST/SSE handlers in commit 796b29e.

### Why / Rationale
Provides the Tasks-as-Code file format, SQLite indexing, referential integrity, and transport-neutral REST/SSE API for Decisions across Tasks, Milestones, Strategies, Glossary, and Decisions.
