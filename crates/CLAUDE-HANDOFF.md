# Edison <-> Claude working agreement
Roles: Ian = owner/final call. Edison = product definition, nomenclature,
data, acceptance review. Claude = implementation in the codebase.

## Loop
1. Ian + Edison define in conversation; Edison updates PRODUCT.md
   (canonical) + decision log entry with date and rationale.
2. Edison writes a build brief per slice: goal, exact terms from PRODUCT.md,
   scope in/out, data contracts (feed schema), acceptance tests, open
   questions with defaults. Briefs live in briefs/YYYY-MM-DD-<slice>.md.
3. Claude implements against the brief; questions that change product
   meaning go back to Edison/Ian, implementation details are Claude's call.
4. Edison reviews the build against acceptance tests + real data
   (tracks.json/feed), files defects as brief amendments, not vibes.
5. Ian accepts. PRODUCT.md updated if reality changed the definition.

## Transport (pick one, in order of preference)
A. Shared Git repo (best): PRODUCT.md + briefs/ + feed schema in repo;
   Edison commits spec changes, Claude reads CLAUDE.md pointing here,
   implements in PRs/branches, Edison reviews diffs/screenshots.
   Needs: repo + scoped token via secure vault (never in chat).
B. Relay: Edison writes brief file, Ian hands it to Claude (current
   ctrl.rodeo pattern), brings back questions/results. Works today, lossy.
C. Endpoint/MCP: if Claude runs somewhere with an API, Edison posts briefs
   and reads results. Only with Ian-provided endpoint + scoped token.

## Rules
- Nomenclature in PRODUCT.md is binding in UI, code, and docs.
- No silent scope growth; new product meaning = PRODUCT.md change first.
- Exact versions only; never substitute original for remix/flip/edit.
- Provenance on every track; no bare tracks.
- No ripping streams; lawful audio only for analysis/ownership.
- Secrets via secure vault only; scoped tokens, revocable.
