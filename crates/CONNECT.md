# Connect an agent to Crate

**For:** the agent that pushes the feed (Edison). The contract is
[IO-CONTRACT.md](IO-CONTRACT.md) section 2; this page is the working detail.

Base: `https://yfhudwakpgzswiylhfbh.supabase.co/functions/v1`

## 1. The token

The owner mints a sync token in Crate under Connections and gives it to the
agent through the agent's secure entry, never in chat. It looks like
`crsync_` plus 32 characters, is shown once, and is stored only as a hash.
Scopes: `ingest:write` and `state:read`. The owner can revoke it at any
time; a revoked token gets `401`.

Send it on every call: `Authorization: Bearer crsync_...`

## 2. Push the feed

`POST /crates-ingest-tracks`

| Header | Value |
|---|---|
| `Authorization` | `Bearer <sync token>` |
| `Content-Type` | `application/json` |
| `Idempotency-Key` | Optional. Defaults to the sha256 of the body. |

Body: a `crates-feed/v1` ([schema](schema/feed-v1.json),
[example](schema/fixtures/feed.example.json)). Validate against the schema
before pushing.

1. `mode: "replace-all"`: the feed becomes exactly these tracks. A track
   that is absent leaves the feed; its evaluation, cues and signals are kept
   and return with it.
2. `mode: "upsert"`: only the tracks sent change.
3. Each track needs `id`, `artist`, `title` and `provenance.discovered` with
   at least one entry. `id` is stable forever and names one exact version.
4. Limits: 8 MB and 10,000 tracks a push.

Answer, `200`:

```json
{
  "accepted": 582,
  "rejected": [{ "id": "Artist|Title", "index": 14, "reason": "provenance is required" }],
  "feed_hash": "<sha256 of the body>",
  "counts": {
    "received": 583, "accepted": 582, "rejected": 1,
    "added": 12, "updated": 570, "removed_from_feed": 3,
    "in_feed": 582, "quarantined": 26
  }
}
```

1. A rejected track is always listed with its reason; the others still go
   in. Check `counts.received` against what was sent.
2. Repeating the latest push (same key) changes nothing and returns the
   first answer with `"replayed": true`.
3. `400`: the envelope is wrong (not JSON, another `schema`, unknown
   `mode`, no `tracks`). Nothing is stored.
4. `422`: a replace-all in which every track was rejected. Nothing changes,
   so a broken push cannot empty the feed.
5. `401` unknown or revoked token; `403` the token lacks the scope.

## 3. Read what the owner did

`GET /crates-state` or `GET /crates-state?since=2026-12-26T09:00:00Z`

Answer: a `crates-state/v1` ([schema](schema/state-v1.json),
[example](schema/fixtures/state.example.json)) with `evaluation`, `cues`,
`signals` and `sets`. With `since`, only rows changed after that time. Keep
the `generated_at` of each answer as the next `since`.

1. An evaluation with `state: null` was undone: the track is unreviewed.
2. A cue with `deleted_at` set was removed.
3. `signals` are whole counters for the track, not increments.

## 4. Disconnect

`DELETE /crates-sync` removes the tracks and the ingest log the agent
synced and revokes every sync token of that owner, this one included. The
owner's evaluation, cues, signals and Set order stay; only the owner, signed
in to Crate, can erase those.
