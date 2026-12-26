# Stable I/O: Edison <-> Claude Code <-> ctrl.rodeo/crates
Principle: files and versioned JSON are the interface. Chat is not.
Every surface below is append/versioned, idempotent, and testable.

## 1. Spec I/O (in repo, public-safe)
crates/PRODUCT.md        canonical definition + nomenclature (Edison writes)
crates/DECISIONS.md      append-only: date, decision, rationale, supersedes
crates/briefs/NNN-*.md  one build slice: goal, scope in/out, acceptance tests
crates/STATUS.md         Claude writes: built, verified, blocked, next
crates/QUESTIONS.md      Claude asks product-meaning questions; Edison/Ian
                         answer inline with date; answered Qs become DECISIONS
crates/CLAUDE.md         pointer: read PRODUCT + latest brief + IO-CONTRACT
Rule: product meaning changes land in PRODUCT/DECISIONS before code.

## 2. Data I/O (Supabase Edge Functions, scoped sync token, private)
POST /functions/v1/ingest-tracks
  Headers: Authorization: Bearer <sync-token>, Idempotency-Key: <feed-hash>
  Body: {schema:"crates-feed/v1", generated_at, mode:"replace-all"|"upsert",
         tracks:[{id, artist, title, version, genre, crate, bpm, key_camelot,
         release_date, added_at, provenance:{...}, sources:[...],
         best_playable:{...}, best_download:{...}, ownership}]}
  Returns: {accepted, rejected:[{id,reason}], counts, feed_hash}
GET  /functions/v1/state?since=<iso>
  Returns evaluation/cues/signals/set-order changes since timestamp:
  {schema:"crates-state/v1", evaluation:[], cues:[], signals:[], sets:[]}
POST /functions/v1/inbox        (receive-from-anyone, later; sender provenance)
DELETE /functions/v1/sync       (revoke + delete synced data)
Rules: stable track IDs forever; exact versions; rejected rows reported,
never silently dropped; replace-all is idempotent; token scopes:
ingest:write, state:read only. No service-role key leaves Supabase.

## 3. Schema I/O (in repo)
crates/schema/feed-v1.json    JSON Schema, contract-tested in CI
crates/schema/state-v1.json   evaluation/cue/signal/set shapes
crates/schema/fixtures/       redacted golden examples (no personal provenance)
Rule: additive changes = minor; breaking = new schema version + migration
note in DECISIONS.md + dual-read window. Edison validates feed against
schema before every push; Claude validates ingest against same schema.

## 4. Code I/O (Git)
Branches: claude/brief-NNN-<slice>; PRs reference brief + acceptance tests.
CI: schema contract tests, RLS tests, build, preview deploy.
Edison reviews PR diff/screenshots vs brief; defects = brief amendments.
Ian merges. STATUS.md updated per merge.

## 5. Human I/O
Ian: final call on product meaning, merges, tokens, purchases.
Edison: definition, data, briefs, acceptance review, daily feed push.
Claude: implementation, migrations, STATUS/QUESTIONS upkeep.
Escalation: QUESTIONS.md entry + ping Ian; never guess product meaning.
