# Crate: build status

Claude writes this file; it changes in every pull request. Reported against
[Brief 001](briefs/2026-12-24-001-hosted-migration.md).

## Slices

| Slice | State | Pull request |
|---|---|---|
| 1. `crates/` static shell, documents, schemas | In review | [#1496](https://github.com/fikei/fikei.github.io/pull/1496) |
| 2. Supabase tables and row-level security | In review | [#1497](https://github.com/fikei/fikei.github.io/pull/1497) |
| 3. Ingest and state Edge Functions, sync token | In review | [#1498](https://github.com/fikei/fikei.github.io/pull/1498) |
| 4. Inbox and Crates at parity with the prototype | In review | this one (stacked on #1498) |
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
7. The app: `app/app.js` and `app/app.css` are the prototype's script and
   styles (build b2220) with six named changes; `app/boot.js` signs in and
   loads tracks and state; `app/store.js` saves evaluation, cues, signals
   and Set order as they change and keeps unsent changes on the device;
   `app/adapt.js` maps the feed to the screens; `app/tokens.js` mints and
   revokes sync tokens in Connections; `app/type.css` is the task app's
   type.

## Verified

1. `node --test "crates/tests/*.test.mjs"`: 70 of 70 pass.
   1. 28 run the migration in PGlite (Postgres in WebAssembly); 14 of
      those drive the function handlers end to end over it.
   2. 11 load the real page and script in jsdom on the example feed: Inbox
      to Keep to Crates, Review and Undo, Remove, hot cues, track detail,
      state loaded from the server, an empty library.
   3. 16 cover the synced store and the feed adapter.
2. The prototype's own 608 tracks, run through the adapter, the validator
   and the page on this Mac (not committed): all 608 accepted after 18 keys
   written as notes ("F Maj") were converted to Camelot; the page listed
   564 in the Inbox with no script error.

## Not verified

1. The migration against the live Supabase project. It has not been
   applied; it runs after Ian merges (QUESTIONS.md Q5).
2. The Edge Functions in Deno. This Mac has neither Deno nor the Supabase
   CLI, so the three `index.ts` wrappers and `db.ts` (about 100 lines, no
   logic) have never run. They are not deployed.
3. Anything in a real browser: sign-in, layout, the task app's type on the
   screens, and above all playback. jsdom plays nothing and lays nothing
   out. The local preview server could not be started in the session that
   wrote this.
4. Anything on an iPhone. PLAYBACK-NOTES.md says YouTube did not play on
   the device through b2220; this port changes nothing in playback, so
   expect the same until that is solved.

## Blocked

Nothing.

## Acceptance tests of Brief 001

| Test | State |
|---|---|
| Hosted app shows the Inbox to Keep to Crates flow on the feed's tracks | Built; tested in jsdom, not in a browser, not hosted until merged |
| Edison pushes the feed by token and the counts match | Built and tested locally; not deployed |
| Evaluation, cues and signals written in the app are readable by the API | Built on both sides and tested locally; not deployed |
| Rekordbox XML export matches the prototype | Not built |
| State export and import round-trips | Not built |
| No service-role key outside Edge Functions | Holds, and a test checks `crates/` for one |
| Provenance is owner-only under row-level security | Built and tested in PGlite; not applied to the live project |

## Next

Slice 5: tests for the Rekordbox export the prototype already carries, and
state export and import (including the prototype's state on a device).
