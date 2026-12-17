+++
title = 'Add Decisions support to static HTML export without embedded media'
status = 'done'
priority = 'medium'
milestone = '261216-decisions-pwa'
tags = ['backend', 'build', 'feature', 'frontend']
summary = 'Included read-only Decisions in jokateko build static HTML snapshots with Available = false on all media descriptors and zero embedded binary or base64 media.'
dependencies = ['261216-implement-decisions-format-entity-links', '261216-implement-decisions-web-ui-media-viewer']
created_at = '2026-12-16T16:41:14Z'
changed_at = '2026-12-17T08:42:47Z'
+++

## Specification
Support Decisions in static HTML snapshots (`jokateko build`) as read-only records while embedding **zero binary or base64 media**, keeping the single self-contained HTML file lightweight.

### 1. Snapshot model and exporter (`internal/model/snapshot.go`, `internal/exporter/snapshot.go`)
- Add `Decisions []Decision` to `model.Snapshot`.
- During `BuildSnapshot`, export all Decisions from the store with `Available = false` on every `question_media` and `options[*].media` descriptor so no binary or base64 data is embedded into the HTML file.
- Run `just generate` and verify `web/packages/ui/src/schemas/models.ts` + `types/drift.ts`.

### 2. Static UI rendering (`web/packages/ui/src/state/bootstrap.ts`, `MediaGallery.tsx`, `DecisionComposer.tsx`)
- Hydrate `decisions` from the embedded snapshot payload in static mode.
- Render all media entries as clean `alt`-text fallback cards (with kind icon, full `alt` description, filename, MIME, size) and zero network requests.
- Hide `DecisionComposer` in static/read-only mode while showing the selected options and answer comment read-only.

## Acceptance Criteria
- [x] `model.Snapshot` and `exporter.BuildSnapshot` include Decisions with `Available = false` on all media descriptors and zero embedded binary/base64 media
- [x] Static HTML snapshots render Decisions read-only with `alt`-text cards and hide the Answer Composer
- [x] Static export with `--mermaidjs=none` keeps Mermaid blocks as raw code blocks
- [x] `just check` passes with Go exporter and Web unit tests

## Completion Summary
- **Completed At:** 2026-12-17T08:42:47Z

### What Was Done
Added optional Decisions slice to model.Snapshot, exported Decisions in exporter.BuildSnapshot with Available = false and zero embedded media, hydrated Decisions in @jokateko/ui SnapshotSchema and store, and added Go and Web unit tests in commit 336c889.

### Why / Rationale
Keeps static single-file HTML snapshots lightweight while preserving Decisions and descriptive alt-text cards offline.
