# Crate: guide for Claude sessions

Crate is the crating app at ctrl.rodeo/crates. Read these before any change,
in this order:

1. [PRODUCT.md](PRODUCT.md): the canonical definition. Its nomenclature is
   binding in the interface, the code and the documents.
2. The newest file in [briefs/](briefs/): the slice being built.
3. [IO-CONTRACT.md](IO-CONTRACT.md): which file each party writes.
4. [STATUS.md](STATUS.md) and [QUESTIONS.md](QUESTIONS.md): where the build
   stands and what waits on Ian or Edison.

Rules that hold for every change:

1. This repository is public. Never commit a real feed, a track list with
   provenance, a token, a service-role key or an audio file. Fixtures in
   `schema/fixtures/` are invented.
2. A change in product meaning lands in PRODUCT.md or DECISIONS.md before
   code. When unsure, add an entry to QUESTIONS.md with a default; never
   guess.
3. Branches are `claude/brief-NNN-<slice>-<5 chars>`; each pull request names
   its brief and the acceptance tests it covers. Ian merges.
4. Bump `VERSION` in `crates/app/shell.js` (and the `?v=` in `crates/index.html`) and in each crates Edge Function
   when its code changes.
5. Run `node --test "crates/tests/*.test.mjs"` before every push.
