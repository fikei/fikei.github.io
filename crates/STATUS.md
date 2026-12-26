# Crate: build status

Claude writes this file; it changes in every pull request. Reported against
[Brief 001](briefs/2026-12-24-001-hosted-migration.md).

## Slices

| Slice | State | Pull request |
|---|---|---|
| 1. `crates/` static shell, documents, schemas | In review | [#1496](https://github.com/fikei/fikei.github.io/pull/1496) |
| 2. Supabase tables and row-level security | In review | this one (stacked on #1496) |
| 3. Ingest and state Edge Functions, sync token | Not started | |
| 4. Inbox and Crates at parity with the prototype | Not started | |
| 5. Rekordbox export, state export and import | Not started | |

## Built

1. `crates/index.html`: sign-in by email link against the ctrl.rodeo
   Supabase project, then the Inbox and Crates tabs with empty states.
2. `schema/feed-v1.json` and `schema/state-v1.json`, with invented fixtures.
3. `app/validate.js`: the one validator the browser, the tests and the Edge
   Functions share.
4. PRODUCT.md, MIGRATION.md, CLAUDE-HANDOFF.md, IO-CONTRACT.md,
   PLAYBACK-NOTES.md, REPO-LAYOUT.md and Brief 001, as handed over on
   26 Dec 2026, unchanged.

5. `supabase/migrations/181_crates.sql`: `crates_tracks`, `crates_evaluation`,
   `crates_cues`, `crates_signals`, `crates_sets`, `crates_sync_tokens`,
   `crates_ingests`, each owner-only; `crates_ingest()` (one transaction per
   push, idempotent by key), `crates_sync_token_verify()` and
   `crates_delete_synced()`, callable by the service role only.

## Verified

1. `node --test "crates/tests/*.test.mjs"`: 26 of 26 pass. 14 of them run
   the migration in PGlite (Postgres in WebAssembly) with stand-ins for
   Supabase's roles and `auth.uid()`.

## Not verified

1. The migration against the live Supabase project. It has not been
   applied; it runs after Ian merges (QUESTIONS.md Q5).
2. The sign-in page in a browser. The local preview server could not be
   started in the session that wrote it.
3. Anything on an iPhone.

## Blocked

Nothing.

## Acceptance tests of Brief 001

| Test | State |
|---|---|
| Hosted app shows the Inbox to Keep to Crates flow on the feed's tracks | Not built |
| Edison pushes the feed by token and the counts match | Not built |
| Evaluation, cues and signals written in the app are readable by the API | Not built |
| Rekordbox XML export matches the prototype | Not built |
| State export and import round-trips | Not built |
| No service-role key outside Edge Functions | Holds: none in the repository |
| Provenance is owner-only under row-level security | Built and tested in PGlite; not applied to the live project |

## Next

Slice 3: Edge Functions `crates-ingest-tracks`, `crates-state` and
`crates-sync`.
