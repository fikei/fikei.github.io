# Crate: build status

Claude writes this file; it changes in every pull request. Reported against
[Brief 001](briefs/2026-12-24-001-hosted-migration.md).

## Slices

| Slice | State | Pull request |
|---|---|---|
| 1. `crates/` static shell, documents, schemas | In review | this one |
| 2. Supabase tables and row-level security | Not started | |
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

## Verified

1. `node --test "crates/tests/*.test.mjs"`: 12 of 12 pass.

## Not verified

1. The sign-in page in a browser. The local preview server could not be
   started in the session that wrote it.
2. Anything on an iPhone.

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
| Provenance is owner-only under row-level security | Not built |

## Next

Slice 2: tables `crates_tracks`, `crates_evaluation`, `crates_cues`,
`crates_signals`, `crates_sets`, `crates_sync_tokens`, `crates_ingests`,
each owner-only.
