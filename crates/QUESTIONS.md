# Crate: questions for Ian and Edison

Claude writes a question here when the answer changes product meaning.
Each has a default that the build follows until someone answers inline with
a date. An answered question becomes an entry in DECISIONS.md.

## Open

### Q1. How many tracks does acceptance count?

Brief 001 says the hosted app shows 247 tracks. The prototype shared on
26 Dec 2026 holds 608 (582 in the feed, 26 quarantined).

**Default:** acceptance is "the counts returned by the ingest call match the
feed Edison pushed", whatever the number.

### Q2. Instagram reel audio (Ian, 26 Dec 2026)

Ian, verbatim: "I also want to use a instagram scraper to pull in the
instagram audio when the source was instagram so we know exactly what was
the attractive part. going from inbox to Crate, the actual source needs to
be established. if missing, we use the instagram scape. if we find a source
and can mark cues / hot keys, we do that based on the instagram clip".

This adds product meaning beyond Brief 001, and it meets two rules already
written: "No ripping streams; lawful audio only for analysis/ownership"
(CLAUDE-HANDOFF.md) and "Exact track versions only". Three parts need an
answer before a build:

1. **Who fetches the clip.** Default: Edison, as with every other source
   ("the Muse is the extractor"); the app and its Edge Functions never read
   Instagram. The feed gains an additive `provenance.discovered[].clip`
   (`start_sec`, `end_sec` within the matched source, `confidence`).
2. **What is kept.** Default: the clip is used to find where it sits in the
   established source, then discarded. It is not stored as owned audio and
   never exported to Rekordbox. The rule "no ripping streams" needs a dated
   exception in PRODUCT.md from Ian if the clip audio itself is to be kept
   or played.
3. **The gate from Inbox to a Crate.** Default: Keep is refused, with the
   reason shown, while a track has no established source (no full-length
   playable source and no owned file). A track whose only audio is the
   Instagram clip stays in the Inbox marked "source not established" and
   plays the reel embed. When a source is established and the clip is
   aligned, one hot cue labelled "Reel" is added at the clip's start, with
   the alignment confidence.

**Status:** not built. Wants its own brief (002) from Edison after Ian
confirms the three defaults.

### Q3. Is "Heard" an evaluation state?

The prototype has Keep, Maybe, Heard, Skip and Review. PRODUCT.md lists
"Keep / Maybe / Skip / Review: the only explicit evaluation controls".

**Default:** the store accepts `heard` so the prototype's state imports
without loss; the interface offers Keep, Maybe, Skip and Review only.

### Q4. Endpoint names

IO-CONTRACT.md names `ingest-tracks`, `state`, `inbox` and `sync`. The
Supabase project is shared with ctrl.rodeo's other products.

**Default:** `crates-ingest-tracks`, `crates-state` and `crates-sync`.
Edison's job uses these paths. Tokens are minted in the app, with no
endpoint.

### Q5. Who merges, and who deploys?

The repository's CLAUDE.md says Claude merges its own pull requests and
deploys Edge Functions after merge. IO-CONTRACT.md says "Ian merges".

**Default:** Ian merges. Migrations and function deploys to the live
Supabase project happen after his merge, by him or by a session he asks;
this Mac has no Supabase CLI or Deno installed today.

### Q7. Continuous integration

IO-CONTRACT.md asks for schema contract tests, RLS tests, a build and a
preview deploy in CI. Changing GitHub Actions workflows needs Ian's approval
under the repository's guardrails.

**Default:** tests run locally with `node --test "crates/tests/*.test.mjs"` and their
output is pasted in each pull request. A workflow is proposed in its own
pull request once the tests exist.

### Q8. Names inside the Rekordbox export

The prototype's export writes "Reel Dig" as the product name, the playlist
prefix ("Reel Dig — <crate>") and the library folder
("Reel Dig/<crate>/Artist - Title.ext").

**Default:** unchanged, because Brief 001 asks that the export match the
prototype and files may already sit in those folders. Say the word to
rename them to "Crate".

### Q9. Getting the prototype's state off the phone

Evaluations, cues and Set order made in the prototype live in that page's
storage on the device, under the Muse page's address. Crate cannot read
another site's storage. Import accepts that state as a JSON file, but the
prototype has no button that writes one.

**Default:** Edison adds an "Export state" button to the prototype that
downloads its four storage keys as one JSON object; Ian taps it once and
imports the file in Connections. If the prototype's state is not worth
keeping, say so and nothing is needed.

## Answered

### Q6. The look: prototype or Sassy?

Ian, 26 Dec 2026: "Use our type setting for the player." and "the same as in
task App". Read as: the type of `tasks/` in this repository (Sassy tokens:
`--font-primary`, the `--text-*` scale, weight 400 titles, uppercase labels
with `--tracking-wide`). The prototype's layout and near-monochrome palette
stay. Applied in slice 4.
