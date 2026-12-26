// Row-level security and ingest tests for supabase/migrations/181_crates.sql,
// run against PGlite (Postgres compiled to WebAssembly), so no server is
// needed. PGlite is not a dependency of this repository; install it once:
//
//   npm install --no-save --prefix crates/tests @electric-sql/pglite
//
// Without it these tests are skipped, and say so.
// Run: node --test "crates/tests/*.test.mjs"

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const load = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const migration = load('../../supabase/migrations/181_crates.sql');
const feed = JSON.parse(load('../schema/fixtures/feed.example.json'));

let PGlite = null;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  // Skipped below.
}
const skip = PGlite ? false : 'PGlite is not installed (see the top of this file)';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const HASH = 'a'.repeat(64);

// What Supabase provides and the migration assumes.
const SUPABASE_STUB = `
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE SCHEMA auth;
  CREATE TABLE auth.users (id UUID PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
    SELECT NULLIF(current_setting('request.jwt.claim.sub', TRUE), '')::uuid
  $$;
  GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
  INSERT INTO auth.users (id) VALUES ('${A}'), ('${B}');
`;

let pg;

/** Run fn as a Supabase role, the way PostgREST does, then reset. */
async function as(role, uid, fn) {
  await pg.exec(`SELECT set_config('request.jwt.claim.sub', '${uid || ''}', FALSE); SET ROLE ${role};`);
  try {
    return await fn();
  } finally {
    await pg.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', FALSE);`);
  }
}

const ingest = (user, key, mode, tracks, rejected = []) =>
  as('service_role', null, async () => {
    const r = await pg.query(
      'SELECT crates_ingest($1, NULL, $2, $3, $4, $5::jsonb, $6::jsonb) AS r',
      [user, key, 'hash-' + key, mode, JSON.stringify(tracks), JSON.stringify(rejected)],
    );
    return r.rows[0].r;
  });

const count = async (sql, params = []) => Number((await pg.query(sql, params)).rows[0].n);

before(async () => {
  if (skip) return;
  pg = new PGlite();
  await pg.exec(SUPABASE_STUB);
  await pg.exec(migration);
});

test('the migration runs twice without error (additive, idempotent)', { skip }, async () => {
  await pg.exec(migration);
});

test('ingest: counts match the feed pushed', { skip }, async () => {
  const r = await ingest(A, 'k1', 'replace-all', feed.tracks, [{ id: 'x', index: 3, reason: 'bad' }]);
  assert.equal(r.accepted, 3);
  assert.deepEqual(r.rejected, [{ id: 'x', index: 3, reason: 'bad' }]);
  assert.deepEqual(r.counts, {
    received: 4, accepted: 3, rejected: 1, added: 3, updated: 0,
    removed_from_feed: 0, in_feed: 3, quarantined: 1,
  });
});

test('ingest: a repeated Idempotency-Key returns the first answer and changes nothing', { skip }, async () => {
  const again = await ingest(A, 'k1', 'replace-all', []);
  assert.equal(again.replayed, true);
  assert.equal(again.counts.in_feed, 3);
  assert.equal(await count('SELECT COUNT(*) AS n FROM crates_tracks WHERE user_id = $1 AND in_feed', [A]), 3);
});

test('ingest: replace-all takes absent tracks out of the feed but deletes nothing', { skip }, async () => {
  const r = await ingest(A, 'k2', 'replace-all', feed.tracks.slice(0, 2));
  assert.equal(r.counts.added, 0);
  assert.equal(r.counts.updated, 2);
  assert.equal(r.counts.removed_from_feed, 1);
  assert.equal(r.counts.in_feed, 2);
  assert.equal(await count('SELECT COUNT(*) AS n FROM crates_tracks WHERE user_id = $1', [A]), 3);
});

test('ingest: upsert leaves the other tracks in the feed and brings one back', { skip }, async () => {
  const r = await ingest(A, 'k3', 'upsert', feed.tracks.slice(2));
  assert.equal(r.counts.updated, 1);
  assert.equal(r.counts.removed_from_feed, 0);
  assert.equal(r.counts.in_feed, 3);
});

test('a track without provenance cannot be stored, even by the service role', { skip }, async () => {
  const bare = { id: 'bare', artist: 'A', title: 'T' };
  await assert.rejects(ingest(A, 'k-bare', 'upsert', [bare]), /crates_tracks_has_provenance/);
  const empty = { ...bare, provenance: { discovered: [] } };
  await assert.rejects(ingest(A, 'k-empty', 'upsert', [empty]), /crates_tracks_has_provenance/);
});

test('tracks and their provenance are owner-only', { skip }, async () => {
  const mine = await as('authenticated', A, () => count('SELECT COUNT(*) AS n FROM crates_tracks'));
  const theirs = await as('authenticated', B, () => count('SELECT COUNT(*) AS n FROM crates_tracks'));
  assert.equal(mine, 3);
  assert.equal(theirs, 0);
  await assert.rejects(as('anon', null, () => pg.query('SELECT 1 FROM crates_tracks')), /permission denied/);
});

test('the owner cannot write tracks or call ingest directly', { skip }, async () => {
  await assert.rejects(
    as('authenticated', A, () => pg.query(
      `INSERT INTO crates_tracks (user_id, id, artist, title, data) VALUES ($1, 'z', 'a', 't', $2::jsonb)`,
      [A, JSON.stringify(feed.tracks[0])],
    )),
    /permission denied/,
  );
  await assert.rejects(
    as('authenticated', A, () => pg.query(
      `SELECT crates_ingest($1, NULL, 'k9', 'h', 'upsert', '[]'::jsonb, '[]'::jsonb)`, [B],
    )),
    /permission denied/,
  );
  await assert.rejects(
    as('authenticated', A, () => pg.query(`SELECT crates_delete_synced($1, TRUE)`, [B])),
    /permission denied/,
  );
});

test('evaluation, cues, signals and sets: the owner writes their own rows only', { skip }, async () => {
  const id = feed.tracks[0].id;
  await as('authenticated', A, async () => {
    await pg.query(`INSERT INTO crates_evaluation (user_id, track_id, state) VALUES ($1, $2, 'keep')`, [A, id]);
    await pg.query(`INSERT INTO crates_cues (user_id, track_id, sec, label) VALUES ($1, $2, 62.4, 'Drop')`, [A, id]);
    await pg.query(`INSERT INTO crates_signals (user_id, track_id, plays) VALUES ($1, $2, 1)`, [A, id]);
    await pg.query(`INSERT INTO crates_sets (user_id, view, track_ids) VALUES ($1, 'all', $2::jsonb)`, [A, JSON.stringify([id])]);
  });
  for (const table of ['crates_evaluation', 'crates_cues', 'crates_signals', 'crates_sets']) {
    assert.equal(await as('authenticated', A, () => count(`SELECT COUNT(*) AS n FROM ${table}`)), 1, table);
    assert.equal(await as('authenticated', B, () => count(`SELECT COUNT(*) AS n FROM ${table}`)), 0, table);
    await assert.rejects(as('anon', null, () => pg.query(`SELECT 1 FROM ${table}`)), /permission denied/, table);
  }
  await assert.rejects(
    as('authenticated', B, () => pg.query(
      `INSERT INTO crates_evaluation (user_id, track_id, state) VALUES ($1, $2, 'skip')`, [A, 'other'],
    )),
    /row-level security/,
  );
  const stolen = await as('authenticated', B, () => pg.query(`UPDATE crates_evaluation SET state = 'skip' RETURNING 1`));
  assert.equal(stolen.rows.length, 0);
});

test('an evaluation state outside the list is refused; null (undone) is kept', { skip }, async () => {
  await assert.rejects(
    as('authenticated', A, () => pg.query(
      `INSERT INTO crates_evaluation (user_id, track_id, state) VALUES ($1, 'q', 'love')`, [A],
    )),
    /check constraint/,
  );
  await as('authenticated', A, () => pg.query(
    `UPDATE crates_evaluation SET state = NULL WHERE track_id = $1`, [feed.tracks[0].id],
  ));
  assert.equal(await count(`SELECT COUNT(*) AS n FROM crates_evaluation WHERE state IS NULL`), 1);
});

test('updated_at moves on every write, so "since" sees the change', { skip }, async () => {
  const before = (await pg.query(`SELECT updated_at FROM crates_signals`)).rows[0].updated_at;
  await new Promise((r) => setTimeout(r, 15));
  await as('authenticated', A, () => pg.query(`UPDATE crates_signals SET plays = plays + 1`));
  const after = (await pg.query(`SELECT updated_at FROM crates_signals`)).rows[0].updated_at;
  assert.ok(new Date(after) > new Date(before));
});

test('sync token: the owner mints and revokes; scopes and hash cannot be changed', { skip }, async () => {
  await as('authenticated', A, () => pg.query(
    `INSERT INTO crates_sync_tokens (user_id, label, token_hash, prefix) VALUES ($1, 'Muse', $2, 'abcd1234')`,
    [A, HASH],
  ));
  await assert.rejects(
    as('authenticated', B, () => pg.query(
      `INSERT INTO crates_sync_tokens (user_id, label, token_hash, prefix) VALUES ($1, 'x', $2, 'p')`,
      [A, 'b'.repeat(64)],
    )),
    /row-level security/,
  );
  await assert.rejects(
    as('authenticated', A, () => pg.query(`UPDATE crates_sync_tokens SET scopes = ARRAY['state:read']`)),
    /permission denied/,
  );
  await assert.rejects(
    as('authenticated', A, () => pg.query(`UPDATE crates_sync_tokens SET token_hash = $1`, ['c'.repeat(64)])),
    /permission denied/,
  );
  assert.equal(await as('authenticated', B, () => count(`SELECT COUNT(*) AS n FROM crates_sync_tokens`)), 0);
  await assert.rejects(
    pg.query(`INSERT INTO crates_sync_tokens (user_id, label, token_hash, prefix, scopes) VALUES ($1, 'x', $2, 'p', ARRAY['admin'])`,
      [A, 'd'.repeat(64)]),
    /check constraint/,
  );
});

test('sync token: only the service role can verify; a revoked token verifies to nothing', { skip }, async () => {
  await assert.rejects(
    as('authenticated', A, () => pg.query(`SELECT * FROM crates_sync_token_verify($1)`, [HASH])),
    /permission denied/,
  );
  await assert.rejects(
    as('anon', null, () => pg.query(`SELECT * FROM crates_sync_token_verify($1)`, [HASH])),
    /permission denied/,
  );
  const ok = await as('service_role', null, () => pg.query(`SELECT * FROM crates_sync_token_verify($1)`, [HASH]));
  assert.equal(ok.rows.length, 1);
  assert.equal(ok.rows[0].user_id, A);
  assert.deepEqual(ok.rows[0].scopes, ['ingest:write', 'state:read']);
  assert.equal(await count(`SELECT COUNT(*) AS n FROM crates_sync_tokens WHERE last_used_at IS NOT NULL`), 1);

  await as('authenticated', A, () => pg.query(`UPDATE crates_sync_tokens SET revoked_at = NOW()`));
  const gone = await as('service_role', null, () => pg.query(`SELECT * FROM crates_sync_token_verify($1)`, [HASH]));
  assert.equal(gone.rows.length, 0);
});

test('delete synced: tracks and log go, tokens are revoked, state stays unless asked', { skip }, async () => {
  await ingest(B, 'kb', 'replace-all', feed.tracks);
  const r = await as('service_role', null, async () =>
    (await pg.query(`SELECT crates_delete_synced($1, FALSE) AS r`, [A])).rows[0].r);
  assert.equal(r.tracks_deleted, 3);
  assert.equal(await count(`SELECT COUNT(*) AS n FROM crates_tracks WHERE user_id = $1`, [A]), 0);
  assert.equal(await count(`SELECT COUNT(*) AS n FROM crates_ingests WHERE user_id = $1`, [A]), 0);
  assert.equal(await count(`SELECT COUNT(*) AS n FROM crates_evaluation WHERE user_id = $1`, [A]), 1);
  assert.equal(await count(`SELECT COUNT(*) AS n FROM crates_tracks WHERE user_id = $1`, [B]), 3, 'the other owner is untouched');
  await as('service_role', null, () => pg.query(`SELECT crates_delete_synced($1, TRUE)`, [A]));
  assert.equal(await count(`SELECT COUNT(*) AS n FROM crates_evaluation WHERE user_id = $1`, [A]), 0);
});
