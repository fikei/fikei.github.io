# From Muse prototype to Ian-owned product
Principle: Muse artifact is a prototype surface, never the system of record.
Everything implemented must be portable: data in versioned JSON schema,
product definition in PRODUCT.md, no Muse-only APIs in core logic.

## Target architecture (Ian-owned)
- Repo (GitHub): app code + PRODUCT.md + briefs/ + feed schema + migrations.
  Edison commits spec/briefs; Claude implements; CI deploys.
- Frontend: static app (GitHub Pages / Cloudflare Pages / Vercel) — same
  single-column Inbox/Crates UI, reads API/feed, no server rendering needed.
- Backend: Supabase (already Ian's stack via ctrl.rodeo): Postgres tables
  tracks, crates, provenance, sources, ownership, evaluation_state, cues,
  signals, sets; Auth; RLS owner-only; Edge Functions for ingest/sync.
- Edison interface: scoped sync token (secure vault, revocable) ->
  POST /functions/v1/ingest-tracks (replace-all/upsert feed, idempotent),
  GET evaluation/cues/signals so Edison learns from listening behavior.
  Same pattern as ctrl.rodeo taste-graph brief. No service-role key.
- Receive-from-anyone: authenticated share endpoint -> Inbox with sender
  provenance, dedupe/version checks before review.
- Files: owned audio stays in Ian's library folder/object storage;
  Rekordbox XML export generated from DB; app stores paths/metadata only.

## Migration steps
1. Freeze feed schema v1 + evaluation/cue/signal state schema; prototype
   exports local state JSON (evaluation, cues, signals, Set order).
2. Create repo; land PRODUCT.md, CLAUDE-HANDOFF.md, briefs/, schema.
3. Claude builds hosted app reading feed JSON (parity with prototype).
4. Supabase tables + ingest Edge Function + sync token; Edison daily job
   pushes feed; app writes evaluation/cues/signals back; Edison reads them.
5. Import prototype local state; verify counts; prototype retired to
   read-only reference. Auth/multi-user only after single-user loop works.

## Portability rules for anything implemented now
- State serializable to JSON, exportable/importable, stable track IDs.
- Business logic (crate classification, source priority, Auto order, soft
  signals) specified in PRODUCT.md/briefs, not trapped in artifact code.
- Feed schema versioned; breaking changes bump version + migration note.

## Decision 2026-12-24: ctrl.rodeo/crates
Ian chose hosting under ctrl.rodeo. Path: /crates (not /player — product is
crating, not performance; /player can redirect later if wanted).
Implication: ctrl.rodeo is GitHub Pages from public repo fikei/fikei.github.io,
so app code + PRODUCT.md/briefs in crates/ would be PUBLIC. Acceptable for
code/docs; personal data must never be committed there — tracks/provenance/
evaluation/cues/signals live only in Supabase behind Auth+RLS, feed pushed
via scoped sync token to Edge Function, never as public JSON in repo.
Same Supabase project as ctrl.rodeo events; separate tables/RLS for crates.
