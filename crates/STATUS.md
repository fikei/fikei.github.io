# Crate: build status

Claude writes this file; it changes in every pull request. Reported against
[Brief 001](briefs/2026-12-24-001-hosted-migration.md).

## Slices

| Slice | State | Pull request |
|---|---|---|
| 1. `crates/` static shell, documents, schemas | In review | [#1496](https://github.com/fikei/fikei.github.io/pull/1496) |
| 2. Supabase tables and row-level security | In review | [#1497](https://github.com/fikei/fikei.github.io/pull/1497) |
| 3. Ingest and state Edge Functions, sync token | In review | this one (stacked on #1497) |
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

6. Edge Functions `crates-ingest-tracks`, `crates-state` and `crates-sync`.
   Their logic is in `supabase/functions/_shared/crates/handlers.js`; each
   `index.ts` is a thin wrapper. [CONNECT.md](CONNECT.md) tells an agent
   how to call them.

## Verified

1. `node --test "crates/tests/*.test.mjs"`: 43 of 43 pass. 28 of them run
   the migration in PGlite (Postgres in WebAssembly) with stand-ins for
   Supabase's roles and `auth.uid()`; 14 of those drive the function
   handlers end to end over it.

## Not verified

1. The migration against the live Supabase project. It has not been
   applied; it runs after Ian merges (QUESTIONS.md Q5).
2. The Edge Functions in Deno. This Mac has neither Deno nor the Supabase
   CLI, so the three `index.ts` wrappers and `db.ts` (about 100 lines, no
   logic) have never run. They are not deployed.
3. The sign-in page in a browser. The local preview server could not be
   started in the session that wrote it.
4. Anything on an iPhone.

## Blocked

Nothing.

## Acceptance tests of Brief 001

| Test | State |
|---|---|
| Hosted app shows the Inbox to Keep to Crates flow on the feed's tracks | Not built |
| Edison pushes the feed by token and the counts match | Built and tested locally; not deployed |
| Evaluation, cues and signals written in the app are readable by the API | API built and tested locally; the app does not write them yet (slice 4) |
| Rekordbox XML export matches the prototype | Not built |
| State export and import round-trips | Not built |
| No service-role key outside Edge Functions | Holds, and a test checks `crates/` for one |
| Provenance is owner-only under row-level security | Built and tested in PGlite; not applied to the live project |

## Next

Slice 4: Inbox and Crates at parity with the prototype, in the task app's
type, reading tracks and writing evaluation, cues, signals and Set order.
