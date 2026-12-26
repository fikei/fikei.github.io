# Crate: decisions

Append-only. Each entry: date, decision, rationale, what it supersedes.
Product meaning is Ian's and Edison's; entries marked "implementation" are
Claude's and can be overturned by either.

## 2026-12-24: hosted at ctrl.rodeo/crates

Ian. The app lives in `crates/` of the public repository
fikei/fikei.github.io. Code and documents only; every track, provenance,
evaluation, cue and signal lives in Supabase behind Auth and row-level
security. Source: [MIGRATION.md](MIGRATION.md). Supersedes the brief's default
of a new private repository.

## 2026-12-26: feed and state schemas, version 1 (implementation)

`schema/feed-v1.json` and `schema/state-v1.json` are written from
[IO-CONTRACT.md](IO-CONTRACT.md) section 2 and from the prototype's data.

1. A feed track requires `id`, `artist`, `title` and `provenance` with at
   least one `discovered` entry. A track without provenance is rejected and
   reported; it is never stored bare.
2. `crate` may be null; the genre is then the crate. This matches the
   prototype, where only Electronic & DJ has crates beneath the genre.
3. Unknown properties on a track are stored and returned untouched, so an
   additive change needs no schema release.
4. Evaluation states are `keep`, `maybe`, `heard`, `skip`, `review`, and
   null for unreviewed. `heard` is in the prototype but not in PRODUCT.md's
   list of controls; see QUESTIONS.md Q3.
5. The state endpoint is named `crates-state`, not `state`, and the others
   `crates-ingest-tracks`, `crates-sync`, because the
   Supabase project is shared with the rest of ctrl.rodeo and a function
   named `state` or `sync` would not say whose it is. See QUESTIONS.md Q4.

## 2026-12-26: the prototype's track id is the stable id (implementation)

The prototype keys evaluation, cues, signals and Set order by
`artist|title`. The feed's `id` is whatever Edison sends, and the state
import maps prototype keys to feed ids by `artist|title`. Rationale: the
import must lose nothing, and the 608 prototype tracks have no duplicate
`artist|title`.

## 2026-12-26: tables in public with a crates_ prefix; tokens minted in the browser (implementation)

1. Tables are `public.crates_*`, not a `crates` schema, so no API setting of
   the shared Supabase project has to change.
2. Tracks are written only by `crates_ingest()`, which only the service role
   may call. The owner's browser reads tracks and writes its own evaluation,
   cues, signals and Set order under row-level security.
3. A sync token is `crsync_` plus 32 random characters, made in the owner's
   browser, shown once, and stored only as its sha256. The owner can rename
   or revoke it; its scopes (`ingest:write`, `state:read`) cannot be changed
   after minting. There is no minting endpoint.
4. A replace-all push takes absent tracks out of the feed (`in_feed = false`)
   and deletes nothing: the evaluation, cues and signals of a track that
   later returns are still there.
5. The database itself refuses a track without provenance, so the rule
   holds even if a function has a fault.

## 2026-12-26: ingest rules (implementation)

1. A push is idempotent against the owner's latest push only. Feed A, then
   feed B, then feed A again applies A again; a plain retry of the latest
   push returns the first answer with `replayed: true`.
2. A wrong envelope (`400`) stores nothing. A bad track is rejected alone,
   with its id and reason, and the rest are stored.
3. A replace-all in which every track is rejected is refused (`422`), so a
   broken push cannot empty the feed.
4. The functions accept a sync token or the owner's session. A sync token
   can delete what was synced and revoke the tokens; only the owner's
   session can erase evaluation, cues, signals and Set order.
5. Function logic lives in plain JavaScript under
   `supabase/functions/_shared/crates/` so it is tested with Node; the
   validator and feed schema there are copies kept in step by
   `crates/tools/sync-shared.mjs` and a test.
