+++
title = 'Implement Decisions Web UI, media viewer, and cross-links'
status = 'done'
priority = 'high'
milestone = '261216-decisions-pwa'
tags = ['feature', 'frontend', 'ui']
summary = 'Built shared @jokateko/ui Decisions view, MediaGallery, single/multi-select Answer Composer, cross-entity links, Valibot drift checks, and i18n parity.'
dependencies = ['261216-implement-decisions-format-entity-links', '261216-implement-read-only-media-engine-and-htt']
created_at = '2026-12-16T16:41:07Z'
changed_at = '2026-12-17T08:42:41Z'
+++

## Specification
Build the shared Decisions UI, half-duplex media viewer, single/multi-select Answer Composer, and cross-entity navigation links inside `web/packages/ui` (`@jokateko/ui`) using Solid.js 2.0, Valibot, and native cascade-layered CSS. Keep `web/apps/embedded/` strictly non-PWA.

### 1. Transport, Schemas, Store, Router, and i18n
- Remove unused `uploadMedia` and `MediaUploadHandle` from `JokatekoTransport` (`types.ts`, `httpTransport.ts`, `localTransport.ts`, `httpTransport.test.ts`); align `mediaId.ts` with `internal/media.ValidateID`.
- Add `'decision.created'`, `'decision.updated'`, `'decision.deleted'` to `SSE_EVENT_TYPES` and `state/sse.ts`.
- Add Valibot schemas for `Decision`, `DecisionOption`, and `MediaDescriptor` in `schemas/models.ts` matching `types/generated.ts` (passing `types/drift.ts`).
- Add Decisions store slice (`decisions`, `pendingDecisionsCount`, `decisionsByEntity`), bootstrap fetch (`GET /api/decisions`), and `#decisions` / `#decision/<id>` routes in `router.ts`.
- Add all new Decisions & Media UI translation keys to BOTH `web/packages/ui/src/utils/i18n.ts` and `internal/config/default.toml` `[translations]` with identical English defaults (passing `i18n.test.ts` and `CFG-010`).

### 2. Decisions View, Media Gallery, and Answer Composer (`web/packages/ui/src/components/decisions/`, `styles/views/decisions.css`)
- `Header.tsx`: add **Decisions** tab with live pending count badge (preserving WCAG 2.5.3 Label-in-Name).
- `DecisionsView.tsx`: filter bar (status: Pending / Answered / Resolved / Dismissed, priority, tag, linked entity), list, and detail view with clickable entity chips (`tasks`, `milestones`, `strategies`, `glossary`, `decisions`, and reverse `linked_by_decisions`).
- `MediaGallery.tsx` (used for both `question_media` and per-option `options[*].media`):
  - Available images render with `alt={media.alt}` and open a native `<dialog>` lightbox (Escape/Prev/Next keyboard support).
  - Available videos with `play_type === 'autoplay-loop'` render `<video autoplay muted loop playsinline controls preload="metadata" aria-label={media.alt} src={transport.resolveMediaUrl(id)}>` (disabling `autoplay` when `prefers-reduced-motion: reduce` is active).
  - Available videos with `play_type === 'normal'` render `<video controls playsinline preload="metadata" aria-label={media.alt} src={transport.resolveMediaUrl(id)}>`.
  - **First-class missing media:** when `media.available === false` or `onError` fires, render a clean fallback card showing kind icon, full `alt` text, filename, MIME, and file size — never a broken image icon or noisy retry loop.
- `DecisionComposer.tsx` (live/p2p mode only; no browser file upload):
  - Accessible radio (`selection_mode === 'single'`) or checkbox (`selection_mode === 'multi'`) option cards showing label, coexisting **"Recommended"** (`recommended`) and **"Already done / Works like this"** (`current`) badges, Markdown/active-Mermaid `description`, and per-option `MediaGallery`.
  - Markdown comment editor + Mermaid preview tab (**hidden when `mermaidSource() === 'none'`**).
  - Pure JSON Submit Answer (`POST /api/decisions/{id}/answer`) and Dismiss (`PUT /api/decisions/{id}/status` with `{ status: "dismissed" }`).

### 3. Entity Cross-Links & Client Search
- Display linked Decisions chips/sections inside `TaskDetailModal.tsx`, `StrategiesView.tsx`, and `GlossaryView.tsx` linking to `#decision/<id>`.
- Include Decisions in global client-side search (`utils/search.ts`).
- Add `data-testid` attributes on all interactive elements.

## Acceptance Criteria
- [x] `JokatekoTransport` drops unused `uploadMedia`, handles `decision.*` SSE events, and Valibot schemas pass `types/drift.ts`
- [x] Decisions view renders `#decisions` and `#decision/<id>`, single/multi-select option cards with coexisting `Recommended` and `Already done / Works like this` badges, active-only Mermaid composer, and cross-links across Tasks, Milestones, Strategies, Glossary, and Decisions
- [x] `MediaGallery` renders image lightbox, HTTP 206 Range videos (`normal` and muted `autoplay-loop` honoring `prefers-reduced-motion`), and clean `alt`-text missing-media cards without broken icons
- [x] All i18n keys match across `i18n.ts` and `default.toml`, and `web/apps/embedded/` remains strictly non-PWA
- [x] `just ui-gate` and `just lint test` pass

## Completion Summary
- **Completed At:** 2026-12-17T08:42:41Z

### What Was Done
Removed unused uploadMedia from JokatekoTransport, aligned mediaId validation, added Valibot Decision schemas and drift checks, i18n keys matching default.toml, DecisionsView, MediaGallery (lightbox, normal/autoplay-loop video honoring prefers-reduced-motion, alt-text missing-media cards), DecisionComposer (coexisting Recommended and Current badges, active-only Mermaid preview), Header pending badge, and cross-links in TaskDetailModal, StrategiesView, and GlossaryView in commit 99a5ce5.

### Why / Rationale
Delivers a shared Solid 2.0 Decisions UI across both the non-PWA embedded daemon and the upcoming Phase 3 hosted PWA.
