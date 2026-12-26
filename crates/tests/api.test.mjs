// End-to-end tests of the Edge Function handlers
// (supabase/functions/_shared/crates/handlers.js) with the real migration
// behind them in PGlite. Only the thin Deno wrapper and the Supabase client
// (db.ts) are not exercised here.
// Needs PGlite; see the top of rls.test.mjs.
// Run: node --test "crates/tests/*.test.mjs"

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  handleIngest, handleState, handleSync, sha256Hex, TOKEN_PREFIX,
} from '../../supabase/functions/_shared/crates/handlers.js';
import { validate } from '../app/validate.js';

const load = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const migration = load('../../supabase/migrations/181_crates.sql');
const feed = JSON.parse(load('../schema/fixtures/feed.example.json'));
const stateSchema = JSON.parse(load('../schema/state-v1.json'));

let PGlite = null;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch { /* skipped below */ }
const skip = PGlite ? false : 'PGlite is not installed (see the top of rls.test.mjs)';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const TOKEN = TOKEN_PREFIX + 'A'.repeat(32);
const READ_ONLY = TOKEN_PREFIX + 'R'.repeat(32);
const B_TOKEN = TOKEN_PREFIX + 'B'.repeat(32);
const BASE = 'https://example.supabase.co/functions/v1/';

let pg;
let db;

before(async () => {
  if (skip) return;
  pg = new PGlite();
  await pg.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id UUID PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', TRUE), '')::uuid $$;
    INSERT INTO auth.users (id) VALUES ('${A}'), ('${B}');
  `);
  await pg.exec(migration);
  const mint = async (user, raw, scopes) => pg.query(
    `INSERT INTO crates_sync_tokens (user_id, label, token_hash, prefix, scopes) VALUES ($1, 'Muse', $2, 'p', $3)`,
    [user, await sha256Hex(raw), scopes],
  );
  await mint(A, TOKEN, ['ingest:write', 'state:read']);
  await mint(A, READ_ONLY, ['state:read']);
  await mint(B, B_TOKEN, ['ingest:write', 'state:read']);

  // The same port db.ts implements, over PGlite.
  db = {
    async verifyToken(hash) {
      const r = await pg.query(`SELECT * FROM crates_sync_token_verify($1)`, [hash]);
      return r.rows[0] || null;
    },
    async userFromJwt(jwt) {
      return jwt === 'jwt-of-a' ? A : null;
    },
    async ingest(a) {
      const r = await pg.query(
        `SELECT crates_ingest($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb) AS r`,
        [a.userId, a.tokenId, a.idempotencyKey, a.feedHash, a.mode, JSON.stringify(a.tracks), JSON.stringify(a.rejected)],
      );
      return r.rows[0].r;
    },
    async state(userId, since) {
      const read = async (t) => (await pg.query(
        `SELECT * FROM ${t} WHERE user_id = $1 AND ($2::timestamptz IS NULL OR updated_at > $2::timestamptz) ORDER BY updated_at`,
        [userId, since],
      )).rows;
      return {
        evaluation: await read('crates_evaluation'), cues: await read('crates_cues'),
        signals: await read('crates_signals'), sets: await read('crates_sets'),
      };
    },
    async deleteSynced(userId, includeState) {
      return (await pg.query(`SELECT crates_delete_synced($1, $2) AS r`, [userId, includeState])).rows[0].r;
    },
  };
});

const push = (body, { token = TOKEN, key } = {}) => handleIngest(new Request(BASE + 'crates-ingest-tracks', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + token, ...(key ? { 'Idempotency-Key': key } : {}) },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}), db);

const getState = (query = '', token = TOKEN) => handleState(new Request(BASE + 'crates-state' + query, {
  headers: { Authorization: 'Bearer ' + token },
}), db);

const inFeed = async (user) => Number((await pg.query(
  `SELECT COUNT(*) AS n FROM crates_tracks WHERE user_id = $1 AND in_feed`, [user])).rows[0].n);

test('ingest: no token, a wrong token and a revoked-looking token are refused', { skip }, async () => {
  const none = await handleIngest(new Request(BASE + 'x', { method: 'POST', body: '{}' }), db);
  assert.equal(none.status, 401);
  assert.equal((await push(feed, { token: TOKEN_PREFIX + 'nope' })).status, 401);
  assert.equal((await push(feed, { token: 'not-a-jwt' })).status, 401);
});

test('ingest: a token without ingest:write is refused', { skip }, async () => {
  const res = await push(feed, { token: READ_ONLY });
  assert.equal(res.status, 403);
  assert.equal(await inFeed(A), 0);
});

test('ingest: the feed goes in and the counts match what was pushed', { skip }, async () => {
  const res = await push(feed);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.accepted, 3);
  assert.deepEqual(body.rejected, []);
  assert.equal(body.counts.received, 3);
  assert.equal(body.counts.in_feed, 3);
  assert.equal(body.counts.quarantined, 1);
  assert.match(body.feed_hash, /^[0-9a-f]{64}$/);
  assert.equal(await inFeed(A), 3);
  assert.equal(await inFeed(B), 0, 'the token writes to its own owner only');
});

test('ingest: pushing the same feed again is a replay', { skip }, async () => {
  const body = await (await push(feed)).json();
  assert.equal(body.replayed, true);
  assert.equal(body.counts.added, 3, 'the first answer is returned');
});

test('ingest: feed A, feed B, feed A again applies A again', { skip }, async () => {
  const smaller = { ...feed, tracks: feed.tracks.slice(0, 1) };
  const b = await (await push(smaller)).json();
  assert.equal(b.counts.in_feed, 1);
  const a = await (await push(feed)).json();
  assert.notEqual(a.replayed, true);
  assert.equal(a.counts.in_feed, 3);
});

test('ingest: a bad track is reported with its id and reason; the rest go in', { skip }, async () => {
  const mixed = JSON.parse(JSON.stringify(feed));
  delete mixed.tracks[1].provenance;
  mixed.tracks.push({ ...mixed.tracks[0] });
  const res = await push(mixed, { key: 'mixed-1' });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.accepted, 2);
  assert.equal(body.counts.received, 4);
  assert.deepEqual(body.rejected.map((r) => r.id), [feed.tracks[1].id, feed.tracks[0].id]);
  assert.match(body.rejected[0].reason, /provenance is required/);
  assert.match(body.rejected[1].reason, /more than once/);
  assert.equal(body.counts.removed_from_feed, 1, 'replace-all: the rejected track left the feed');
});

test('ingest: a wrong envelope stores nothing', { skip }, async () => {
  await push(feed, { key: 'reset' });
  for (const bad of ['not json', { schema: 'crates-feed/v2', mode: 'upsert', tracks: [] },
    { schema: 'crates-feed/v1', mode: 'append', tracks: [] }, { schema: 'crates-feed/v1', mode: 'upsert' }]) {
    const res = await push(bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  assert.equal(await inFeed(A), 3);
});

test('ingest: a replace-all in which every track is bad does not empty the feed', { skip }, async () => {
  const res = await push({ schema: 'crates-feed/v1', mode: 'replace-all', tracks: [{ id: 'x' }, { id: 'y' }] });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).rejected.length, 2);
  assert.equal(await inFeed(A), 3);
});

test('ingest: the owner signed in to the app can push too', { skip }, async () => {
  const res = await push({ ...feed, mode: 'upsert' }, { token: 'jwt-of-a', key: 'owner-1' });
  assert.equal(res.status, 200);
});

test('state: what the app wrote comes back as a valid crates-state/v1', { skip }, async () => {
  const id = feed.tracks[0].id;
  await pg.query(`INSERT INTO crates_evaluation (user_id, track_id, state) VALUES ($1, $2, 'keep')`, [A, id]);
  await pg.query(`INSERT INTO crates_cues (user_id, track_id, sec, label, source_platform, source_id) VALUES ($1, $2, 62.4, 'Drop', 'youtube', 'EXAMPLE0001')`, [A, id]);
  await pg.query(`INSERT INTO crates_signals (user_id, track_id, plays, completions, early_skips) VALUES ($1, $2, 2, 1, '[{"sec": 4}]')`, [A, id]);
  await pg.query(`INSERT INTO crates_sets (user_id, view, track_ids) VALUES ($1, 'c:UKG & Breaks', $2::jsonb)`, [A, JSON.stringify([id])]);
  await pg.query(`INSERT INTO crates_evaluation (user_id, track_id, state) VALUES ($1, 'theirs', 'skip')`, [B]);

  const res = await getState();
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(validate(body, stateSchema), []);
  assert.deepEqual(body.evaluation.map((e) => [e.track_id, e.state]), [[id, 'keep']]);
  assert.deepEqual(body.cues.map((c) => [c.sec, c.label, c.source_id]), [[62.4, 'Drop', 'EXAMPLE0001']]);
  assert.equal(body.signals[0].plays, 2);
  assert.deepEqual(body.signals[0].early_skips, [{ sec: 4 }]);
  assert.deepEqual(body.sets[0].track_ids, [id]);
});

test('state: since returns only what changed after it', { skip }, async () => {
  const mark = new Date().toISOString();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await (await getState('?since=' + encodeURIComponent(mark))).json()).evaluation.length, 0);
  await pg.query(`UPDATE crates_evaluation SET state = NULL WHERE user_id = $1`, [A]);
  const body = await (await getState('?since=' + encodeURIComponent(mark))).json();
  assert.deepEqual(body.evaluation.map((e) => e.state), [null], 'an undo is reported');
  assert.equal(body.cues.length, 0);
  assert.equal(body.since, new Date(mark).toISOString());
  assert.equal((await getState('?since=yesterday')).status, 400);
});

test('state: the read-only token may read; another owner sees only their own', { skip }, async () => {
  assert.equal((await getState('', READ_ONLY)).status, 200);
  const theirs = await (await getState('', B_TOKEN)).json();
  assert.deepEqual(theirs.evaluation.map((e) => e.track_id), ['theirs']);
  assert.equal(theirs.cues.length, 0);
});

test('methods other than the one each endpoint takes are refused', { skip }, async () => {
  const h = { Authorization: 'Bearer ' + TOKEN };
  assert.equal((await handleIngest(new Request(BASE + 'x', { headers: h }), db)).status, 405);
  assert.equal((await handleState(new Request(BASE + 'x', { method: 'DELETE', headers: h }), db)).status, 405);
  assert.equal((await handleSync(new Request(BASE + 'x', { headers: h }), db)).status, 405);
  assert.equal((await handleState(new Request(BASE + 'x', { method: 'OPTIONS' }), db)).status, 200);
});

test('sync delete: a token cannot erase state; it removes what was synced and revokes itself', { skip }, async () => {
  const del = (query, token) => handleSync(new Request(BASE + 'crates-sync' + query, {
    method: 'DELETE', headers: { Authorization: 'Bearer ' + token },
  }), db);
  assert.equal((await del('', READ_ONLY)).status, 403);
  assert.equal((await del('?state=1', TOKEN)).status, 403);
  const res = await del('', TOKEN);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.tracks_deleted, 3);
  assert.equal(body.tokens_revoked, 2);
  assert.equal(await inFeed(A), 0);
  assert.equal((await push(feed, { key: 'after-revoke' })).status, 401, 'the token no longer works');
  assert.equal((await getState('', 'jwt-of-a')).status, 200);
  const state = await (await getState('', 'jwt-of-a')).json();
  assert.equal(state.cues.length, 1, 'the owner state was kept');
  assert.equal((await del('?state=1', 'jwt-of-a')).status, 200);
  assert.equal((await (await getState('', 'jwt-of-a')).json()).cues.length, 0);
});
