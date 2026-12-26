# Crate — product definition (canonical)
Owner: Ian. Product definition: Edison. Implementation: Claude.
This file is the source of truth. PROMPT.md is the working log/appendix;
where they conflict, this file wins. Decisions change here first, with date.

## What it is
A crating app: collect music from anywhere, evaluate it, file it, own it,
hand it to Rekordbox cleanly. Not a DJ performance app; not Rekordbox.
Set building is a future, separate product.

## Nomenclature (use exactly these terms)
- Collect: sources music is gathered from (Instagram, Spotify, YouTube,
  SoundCloud, Bandcamp, Shazam, people sending tracks). Each connection has
  a pull-from start date, then incremental sync.
- Inbox: review queue, not a folder. Unlistened arrivals + marked-for-review.
  Default landing view. Badge = unreviewed count.
- Crate (noun): genre box; the pool of accepted music, unordered.
- Crate (verb): run the full process on music — ingest with provenance,
  classify into genre/crate (open a new genre if none fits), resolve
  full-length non-Spotify playback, free/highest-quality download path,
  BPM/Camelot/dates, persist to feed.
- New: an evaluation state, never a crate. A track is new AND in its crate.
- Uncommitted: auto-crated provisionally, not yet kept. One-gesture remove.
- Keep / Maybe / Skip / Review: the only explicit evaluation controls,
  plus Cue. Everything else is captured behavior.
- Hot cue: marked good section (timestamp + label), exports to Rekordbox
  as position mark. Store source version + alignment confidence.
- Soft signals: early skip, seek-skip, completion, replay, cue-mark.
  Invisible capture; repeated negatives may promote a removal suggestion,
  user confirms. Never auto-delete.
- Play & own: full-length off-Spotify first (native > YouTube > SoundCloud >
  Audius > Bandcamp), Spotify = 30s preview tier, labeled. Download:
  free first, else highest quality (Bandcamp FLAC > Beatport WAV >
  Traxsource > Qobuz), labeled with quality + store.
- Provenance: every track carries where it was discovered — exact reel/post
  + profile, or channel/video, or sender, or playlist — plus context.
- Set / Auto: future set-builder. Manual order vs intelligent framing.
  Never pollutes crates. Rekordbox export uses Set by default.

## Core loop
Arrive (any source/anyone) -> auto-crated provisionally + Inbox ->
first listen -> keep/maybe/skip/review + hot cues -> own (free/buy) ->
analyze audio (BPM/key) -> Rekordbox XML handoff (canonical folders,
embedded tags, playlists mirror crates, idempotent re-export).
App owns crate/provenance/ownership; Rekordbox owns beatgrid/cues/analysis.
Read Rekordbox analysis back as separate fields; never overwrite silently.

## Design rules
Single column. Super simple, abstracted, no bloat. BPM/Camelot/genre visible
at a glance while browsing/ordering. Near-monochrome, typography-led.
Behavior captured invisibly; explicit controls minimal.

## Inbox row minimalism (Ian, 2026-12-24 voice)
Inbox is just a clean list of track rows, as minimal as possible. Row shows:
play control, title, artist, quiet BPM/Camelot. No source/provenance/ownership/
download metadata on the row. Tapping the row (not play) opens track detail —
basic info, provenance, sources, ownership, cues — as a second level.
Evaluation controls stay minimal/gestural; detail holds everything else.
