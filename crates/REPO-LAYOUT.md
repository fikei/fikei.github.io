crates/
  index.html            static app shell (GitHub Pages)
  app/                  frontend source (vanilla or framework, Claude's call)
  PRODUCT.md            canonical definition (Edison-owned)
  MIGRATION.md          architecture + decisions
  CLAUDE-HANDOFF.md     Edison<->Claude working agreement
  CLAUDE.md             pointer: read PRODUCT.md + latest brief before coding
  briefs/               dated build briefs (Edison-owned)
  schema/               feed + state JSON schemas, versioned
  supabase/
    migrations/         tables, RLS, indexes
    functions/          ingest-tracks, evaluation/cues/signals APIs
  tests/                acceptance tests from briefs
Never in repo: personal feed/data, tokens, service-role keys, audio files.
