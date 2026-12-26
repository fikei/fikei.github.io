-- ============================================
-- 181: Crate (ctrl.rodeo/crates) — tracks, evaluation, cues, signals, sets,
--      sync tokens and the ingest log
-- ============================================
-- Brief 001, slice 2 (crates/briefs/2026-12-24-001-hosted-migration.md).
--   * Every table is owner-only under row-level security. Provenance lives
--     inside crates_tracks.data and is never readable by anon or by another
--     user.
--   * The owner's browser reads tracks and reads/writes its own evaluation,
--     cues, signals and Set order.
--   * Tracks are written only by crates_ingest(), which only service_role
--     may call (the crates-ingest-tracks Edge Function, after it has
--     checked a sync token or the owner's session).
--   * An agent holds a sync token ("crsync_" + 32 chars). Only its sha256
--     is stored. Scopes: ingest:write, state:read. Revocable.
-- Tables are prefixed crates_ in public so no API setting has to change.
-- Additive only: no drops.

-- ---------- updated_at ----------
CREATE OR REPLACE FUNCTION crates_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

-- ---------- tracks ----------
CREATE TABLE IF NOT EXISTS crates_tracks (
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id            TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 512),
  artist        TEXT NOT NULL,
  title         TEXT NOT NULL,
  genre         TEXT,
  crate         TEXT,
  quarantined   BOOLEAN NOT NULL DEFAULT FALSE,
  in_feed       BOOLEAN NOT NULL DEFAULT TRUE,
  data          JSONB NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, id),
  -- No bare tracks: provenance with at least one discovery entry.
  -- CASE, not AND: a missing path is NULL, and a NULL check passes.
  CONSTRAINT crates_tracks_has_provenance CHECK (
    CASE
      WHEN jsonb_typeof(data #> '{provenance,discovered}') IS DISTINCT FROM 'array' THEN FALSE
      ELSE jsonb_array_length(data #> '{provenance,discovered}') >= 1
    END
  )
);
CREATE INDEX IF NOT EXISTS crates_tracks_feed_idx
  ON crates_tracks (user_id, in_feed, quarantined);

COMMENT ON TABLE crates_tracks IS 'Crate: one row per exact track version in an owner''s feed. data holds the whole crates-feed/v1 track, provenance included.';
COMMENT ON COLUMN crates_tracks.in_feed IS 'False after a replace-all ingest that no longer carried the track. The row and its evaluation, cues and signals are kept.';

DROP TRIGGER IF EXISTS crates_tracks_touch ON crates_tracks;
CREATE TRIGGER crates_tracks_touch BEFORE UPDATE ON crates_tracks
  FOR EACH ROW EXECUTE FUNCTION crates_touch_updated_at();

ALTER TABLE crates_tracks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "crates_tracks: owner select" ON crates_tracks;
CREATE POLICY "crates_tracks: owner select" ON crates_tracks
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

REVOKE ALL ON crates_tracks FROM anon, authenticated;
GRANT SELECT ON crates_tracks TO authenticated;

-- ---------- evaluation ----------
CREATE TABLE IF NOT EXISTS crates_evaluation (
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  track_id   TEXT NOT NULL,
  state      TEXT CHECK (state IN ('keep', 'maybe', 'heard', 'skip', 'review')),
  at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, track_id)
);
CREATE INDEX IF NOT EXISTS crates_evaluation_since_idx
  ON crates_evaluation (user_id, updated_at);

COMMENT ON COLUMN crates_evaluation.state IS 'NULL: the evaluation was undone; the track is unreviewed again. The row stays so the state API reports the change.';

DROP TRIGGER IF EXISTS crates_evaluation_touch ON crates_evaluation;
CREATE TRIGGER crates_evaluation_touch BEFORE INSERT OR UPDATE ON crates_evaluation
  FOR EACH ROW EXECUTE FUNCTION crates_touch_updated_at();

-- ---------- hot cues ----------
CREATE TABLE IF NOT EXISTS crates_cues (
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  track_id        TEXT NOT NULL,
  sec             NUMERIC(8,1) NOT NULL CHECK (sec >= 0),
  label           TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 64),
  at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source_platform TEXT,
  source_id       TEXT,
  confidence      NUMERIC CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  deleted_at      TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, track_id, sec, label)
);
CREATE INDEX IF NOT EXISTS crates_cues_since_idx
  ON crates_cues (user_id, updated_at);

COMMENT ON COLUMN crates_cues.source_id IS 'The source version the cue was marked on; a cue is a position in that exact audio.';

DROP TRIGGER IF EXISTS crates_cues_touch ON crates_cues;
CREATE TRIGGER crates_cues_touch BEFORE INSERT OR UPDATE ON crates_cues
  FOR EACH ROW EXECUTE FUNCTION crates_touch_updated_at();

-- ---------- soft signals ----------
CREATE TABLE IF NOT EXISTS crates_signals (
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  track_id     TEXT NOT NULL,
  plays        INTEGER NOT NULL DEFAULT 0 CHECK (plays >= 0),
  completions  INTEGER NOT NULL DEFAULT 0 CHECK (completions >= 0),
  replays      INTEGER NOT NULL DEFAULT 0 CHECK (replays >= 0),
  cue_marks    INTEGER NOT NULL DEFAULT 0 CHECK (cue_marks >= 0),
  early_skips  JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(early_skips) = 'array'),
  seek_skips   JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(seek_skips) = 'array'),
  dismissed_at TIMESTAMPTZ,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, track_id)
);
CREATE INDEX IF NOT EXISTS crates_signals_since_idx
  ON crates_signals (user_id, updated_at);

DROP TRIGGER IF EXISTS crates_signals_touch ON crates_signals;
CREATE TRIGGER crates_signals_touch BEFORE INSERT OR UPDATE ON crates_signals
  FOR EACH ROW EXECUTE FUNCTION crates_touch_updated_at();

-- ---------- Set order ----------
CREATE TABLE IF NOT EXISTS crates_sets (
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  view       TEXT NOT NULL CHECK (length(view) BETWEEN 1 AND 256),
  track_ids  JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(track_ids) = 'array'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, view)
);

COMMENT ON COLUMN crates_sets.view IS '"all", "g:<genre>" or "c:<crate>": the pool the manual order belongs to.';

DROP TRIGGER IF EXISTS crates_sets_touch ON crates_sets;
CREATE TRIGGER crates_sets_touch BEFORE INSERT OR UPDATE ON crates_sets
  FOR EACH ROW EXECUTE FUNCTION crates_touch_updated_at();

-- ---------- owner-only policies for the four state tables ----------
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['crates_evaluation', 'crates_cues', 'crates_signals', 'crates_sets']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "%s: owner select" ON %I', t, t);
    EXECUTE format('CREATE POLICY "%s: owner select" ON %I FOR SELECT TO authenticated USING (auth.uid() = user_id)', t, t);
    EXECUTE format('DROP POLICY IF EXISTS "%s: owner insert" ON %I', t, t);
    EXECUTE format('CREATE POLICY "%s: owner insert" ON %I FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id)', t, t);
    EXECUTE format('DROP POLICY IF EXISTS "%s: owner update" ON %I', t, t);
    EXECUTE format('CREATE POLICY "%s: owner update" ON %I FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)', t, t);
    EXECUTE format('DROP POLICY IF EXISTS "%s: owner delete" ON %I', t, t);
    EXECUTE format('CREATE POLICY "%s: owner delete" ON %I FOR DELETE TO authenticated USING (auth.uid() = user_id)', t, t);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO authenticated', t);
  END LOOP;
END;
$$;

-- ---------- sync tokens ----------
CREATE TABLE IF NOT EXISTS crates_sync_tokens (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label        TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 64),
  token_hash   TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  prefix       TEXT NOT NULL CHECK (length(prefix) <= 8),
  scopes       TEXT[] NOT NULL DEFAULT ARRAY['ingest:write', 'state:read']
               CHECK (scopes <@ ARRAY['ingest:write', 'state:read']),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS crates_sync_tokens_user_idx
  ON crates_sync_tokens (user_id, created_at DESC);

COMMENT ON TABLE crates_sync_tokens IS 'Crate: scoped, revocable tokens an agent uses to push the feed and read state. The raw token is shown once in the browser that minted it; only its sha256 is stored.';

ALTER TABLE crates_sync_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "crates_sync_tokens: owner select" ON crates_sync_tokens;
CREATE POLICY "crates_sync_tokens: owner select" ON crates_sync_tokens
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "crates_sync_tokens: owner insert" ON crates_sync_tokens;
CREATE POLICY "crates_sync_tokens: owner insert" ON crates_sync_tokens
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id AND revoked_at IS NULL);

DROP POLICY IF EXISTS "crates_sync_tokens: owner update" ON crates_sync_tokens;
CREATE POLICY "crates_sync_tokens: owner update" ON crates_sync_tokens
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

REVOKE ALL ON crates_sync_tokens FROM anon, authenticated;
GRANT SELECT, INSERT ON crates_sync_tokens TO authenticated;
-- The owner may rename or revoke a token, never change what it is or can do.
GRANT UPDATE (label, revoked_at) ON crates_sync_tokens TO authenticated;

-- Look a token up by hash. Only Edge Functions (service_role) may call it.
CREATE OR REPLACE FUNCTION crates_sync_token_verify(p_hash TEXT)
RETURNS TABLE (user_id UUID, token_id UUID, scopes TEXT[])
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  UPDATE crates_sync_tokens t
     SET last_used_at = NOW()
   WHERE t.token_hash = p_hash
     AND t.revoked_at IS NULL
  RETURNING t.user_id, t.id, t.scopes;
END;
$$;

REVOKE ALL ON FUNCTION crates_sync_token_verify(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION crates_sync_token_verify(TEXT) TO service_role;

-- ---------- ingest log ----------
CREATE TABLE IF NOT EXISTS crates_ingests (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_id        UUID REFERENCES crates_sync_tokens(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 128),
  feed_hash       TEXT NOT NULL,
  mode            TEXT NOT NULL CHECK (mode IN ('replace-all', 'upsert')),
  response        JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (user_id, idempotency_key)
);

COMMENT ON TABLE crates_ingests IS 'Crate: one row per feed push. The stored response is returned again for a repeated Idempotency-Key, so a retry changes nothing.';

ALTER TABLE crates_ingests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "crates_ingests: owner select" ON crates_ingests;
CREATE POLICY "crates_ingests: owner select" ON crates_ingests
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

REVOKE ALL ON crates_ingests FROM anon, authenticated;
GRANT SELECT ON crates_ingests TO authenticated;

-- ---------- ingest ----------
-- One transaction per push. p_tracks is an array of crates-feed/v1 tracks
-- the Edge Function has already validated; p_rejected is what it refused.
-- replace-all marks every track of the owner that is not in p_tracks as out
-- of the feed; nothing is deleted. A repeated key returns the first answer.
CREATE OR REPLACE FUNCTION crates_ingest(
  p_user_id         UUID,
  p_token_id        UUID,
  p_idempotency_key TEXT,
  p_feed_hash       TEXT,
  p_mode            TEXT,
  p_tracks          JSONB,
  p_rejected        JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prior    JSONB;
  v_added    INTEGER := 0;
  v_updated  INTEGER := 0;
  v_removed  INTEGER := 0;
  v_response JSONB;
BEGIN
  IF p_mode NOT IN ('replace-all', 'upsert') THEN
    RAISE EXCEPTION 'crates_ingest: unknown mode %', p_mode;
  END IF;
  IF jsonb_typeof(p_tracks) <> 'array' THEN
    RAISE EXCEPTION 'crates_ingest: tracks must be an array';
  END IF;

  -- Serialize pushes per owner so two retries cannot interleave.
  PERFORM pg_advisory_xact_lock(hashtextextended('crates_ingest:' || p_user_id::text, 0));

  -- A retry is a repeat of the owner's LATEST push. The same key seen again
  -- after a different push is a real change (feed A, feed B, feed A again)
  -- and is applied.
  SELECT response INTO v_prior
    FROM (
      SELECT idempotency_key, response
        FROM crates_ingests
       WHERE user_id = p_user_id
       ORDER BY created_at DESC, id DESC
       LIMIT 1
    ) latest
   WHERE latest.idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN v_prior || jsonb_build_object('replayed', TRUE);
  END IF;

  WITH incoming AS (
    SELECT t ->> 'id' AS id, t AS data
      FROM jsonb_array_elements(p_tracks) AS t
  ), upserted AS (
    INSERT INTO crates_tracks AS ct
      (user_id, id, artist, title, genre, crate, quarantined, in_feed, data)
    SELECT p_user_id, i.id, i.data ->> 'artist', i.data ->> 'title',
           i.data ->> 'genre', i.data ->> 'crate',
           COALESCE((i.data ->> 'quarantined')::boolean, FALSE), TRUE, i.data
      FROM incoming i
    ON CONFLICT (user_id, id) DO UPDATE
      SET artist = EXCLUDED.artist,
          title = EXCLUDED.title,
          genre = EXCLUDED.genre,
          crate = EXCLUDED.crate,
          quarantined = EXCLUDED.quarantined,
          in_feed = TRUE,
          data = EXCLUDED.data
    RETURNING (xmax = 0) AS inserted
  )
  SELECT COUNT(*) FILTER (WHERE inserted), COUNT(*) FILTER (WHERE NOT inserted)
    INTO v_added, v_updated
    FROM upserted;

  IF p_mode = 'replace-all' THEN
    WITH gone AS (
      UPDATE crates_tracks ct
         SET in_feed = FALSE
       WHERE ct.user_id = p_user_id
         AND ct.in_feed
         AND NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements(p_tracks) AS t
            WHERE t ->> 'id' = ct.id
         )
      RETURNING 1
    )
    SELECT COUNT(*) INTO v_removed FROM gone;
  END IF;

  v_response := jsonb_build_object(
    'accepted', jsonb_array_length(p_tracks),
    'rejected', COALESCE(p_rejected, '[]'::jsonb),
    'feed_hash', p_feed_hash,
    'counts', jsonb_build_object(
      'received', jsonb_array_length(p_tracks) + jsonb_array_length(COALESCE(p_rejected, '[]'::jsonb)),
      'accepted', jsonb_array_length(p_tracks),
      'rejected', jsonb_array_length(COALESCE(p_rejected, '[]'::jsonb)),
      'added', v_added,
      'updated', v_updated,
      'removed_from_feed', v_removed,
      'in_feed', (SELECT COUNT(*) FROM crates_tracks WHERE user_id = p_user_id AND in_feed),
      'quarantined', (SELECT COUNT(*) FROM crates_tracks WHERE user_id = p_user_id AND in_feed AND quarantined)
    )
  );

  INSERT INTO crates_ingests (user_id, token_id, idempotency_key, feed_hash, mode, response)
  VALUES (p_user_id, p_token_id, p_idempotency_key, p_feed_hash, p_mode, v_response)
  ON CONFLICT (user_id, idempotency_key) DO UPDATE
    SET token_id = EXCLUDED.token_id,
        feed_hash = EXCLUDED.feed_hash,
        mode = EXCLUDED.mode,
        response = EXCLUDED.response,
        created_at = clock_timestamp();

  RETURN v_response;
END;
$$;

REVOKE ALL ON FUNCTION crates_ingest(UUID, UUID, TEXT, TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION crates_ingest(UUID, UUID, TEXT, TEXT, TEXT, JSONB, JSONB) TO service_role;

-- ---------- delete everything synced (DELETE /functions/v1/crates-sync) ----------
-- Removes the owner's tracks and ingest log and revokes every token. The
-- owner's own evaluation, cues, signals and Set order go too only when
-- p_include_state is true.
CREATE OR REPLACE FUNCTION crates_delete_synced(p_user_id UUID, p_include_state BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tracks INTEGER;
  v_tokens INTEGER;
BEGIN
  WITH d AS (DELETE FROM crates_tracks WHERE user_id = p_user_id RETURNING 1)
  SELECT COUNT(*) INTO v_tracks FROM d;
  DELETE FROM crates_ingests WHERE user_id = p_user_id;
  WITH r AS (
    UPDATE crates_sync_tokens SET revoked_at = NOW()
     WHERE user_id = p_user_id AND revoked_at IS NULL RETURNING 1
  )
  SELECT COUNT(*) INTO v_tokens FROM r;
  IF p_include_state THEN
    DELETE FROM crates_evaluation WHERE user_id = p_user_id;
    DELETE FROM crates_cues WHERE user_id = p_user_id;
    DELETE FROM crates_signals WHERE user_id = p_user_id;
    DELETE FROM crates_sets WHERE user_id = p_user_id;
  END IF;
  RETURN jsonb_build_object('tracks_deleted', v_tracks, 'tokens_revoked', v_tokens,
                            'state_deleted', p_include_state);
END;
$$;

REVOKE ALL ON FUNCTION crates_delete_synced(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION crates_delete_synced(UUID, BOOLEAN) TO service_role;
