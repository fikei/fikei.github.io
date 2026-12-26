# Brief 001: hosted migration foundation
Goal: move Inbox/Crates prototype to Ian-owned infra without losing data
or product definition. Read PRODUCT.md + MIGRATION.md first; terms binding.
Scope in: repo layout, feed/state JSON schemas (versioned), static frontend
parity (Inbox/Crates/evaluation/cues/signals/Rekordbox export), Supabase
schema + RLS, ingest-tracks Edge Function with scoped sync token,
evaluation/cues/signals read API for Edison, prototype state import.
Scope out: set builder, multi-user/social, payments, native apps.
Acceptance: hosted app shows 247 tracks Inbox->Keep->Crates flow; Edison
pushes feed via token and counts match; evaluation/cue/signal written in
app readable via API; Rekordbox XML export matches prototype; state
export/import round-trips; no service-role key outside Edge Functions;
provenance owner-only under RLS.
Open questions (defaults): host = GitHub Pages or Cloudflare Pages;
repo = new private repo; auth = Supabase email magic link, single user.

Update 2026-12-24: host path decided — ctrl.rodeo/crates in existing
fikei/fikei.github.io GitHub Pages repo, crates/ folder. Public repo:
code/docs only; all personal data in Supabase Auth+RLS, no public feed JSON.
