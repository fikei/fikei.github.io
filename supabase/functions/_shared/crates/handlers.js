// Crate: the request handlers behind the three Edge Functions, written
// against web-standard Request and Response and a small `db` port, so the
// same code runs in Deno (supabase/functions/crates-*/index.ts) and under
// node --test (crates/tests/api.test.mjs, with PGlite behind the port).
//
// The port:
//   db.verifyToken(hash)            -> { user_id, token_id, scopes } | null
//   db.userFromJwt(jwt)             -> user id | null
//   db.ingest({ userId, tokenId, idempotencyKey, feedHash, mode, tracks, rejected }) -> response object
//   db.state(userId, sinceIso|null) -> { evaluation, cues, signals, sets } (table rows)
//   db.deleteSynced(userId, includeState) -> object

import { validate, describe, partitionTracks } from './validate.js';
import { feedSchema } from './feed-schema.js';

export const TOKEN_PREFIX = 'crsync_';
export const MAX_BODY_BYTES = 8 * 1024 * 1024;
export const MAX_TRACKS = 10000;

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, idempotency-key',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
};

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

const fail = (status, error, detail) => json(detail ? { error, detail } : { error }, status);

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Who is calling. A sync token carries its own scopes; the owner's session
 * (a Supabase JWT from the app) may do everything with their own data.
 * Returns { userId, tokenId, scopes, kind } or a Response to send back.
 */
export async function authenticate(req, db) {
  const header = req.headers.get('Authorization') || '';
  const bearer = header.replace(/^Bearer\s+/i, '').trim();
  if (!bearer || bearer === header.trim()) return fail(401, 'missing bearer token');

  if (bearer.startsWith(TOKEN_PREFIX)) {
    const row = await db.verifyToken(await sha256Hex(bearer));
    if (!row) return fail(401, 'unknown or revoked sync token');
    return { userId: row.user_id, tokenId: row.token_id, scopes: row.scopes || [], kind: 'token' };
  }

  const userId = await db.userFromJwt(bearer);
  if (!userId) return fail(401, 'invalid session');
  return { userId, tokenId: null, scopes: ['ingest:write', 'state:read'], kind: 'owner' };
}

function needs(who, scope) {
  return who.scopes.includes(scope) ? null : fail(403, 'token lacks scope ' + scope);
}

/** POST crates-ingest-tracks */
export async function handleIngest(req, db) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return fail(405, 'POST only');

  const who = await authenticate(req, db);
  if (who instanceof Response) return who;
  const denied = needs(who, 'ingest:write');
  if (denied) return denied;

  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return fail(413, 'feed is larger than 8 MB');

  let feed;
  try {
    feed = JSON.parse(raw);
  } catch {
    return fail(400, 'body is not JSON');
  }

  // The envelope must be right; a wrong envelope stores nothing.
  const envelope = { ...feed, tracks: [] };
  const envelopeErrors = validate(envelope, feedSchema);
  if (!feed || typeof feed !== 'object' || !Array.isArray(feed.tracks)) {
    return fail(400, 'not a crates-feed/v1', 'tracks must be an array');
  }
  if (envelopeErrors.length) return fail(400, 'not a crates-feed/v1', describe(envelopeErrors));
  if (feed.tracks.length > MAX_TRACKS) return fail(413, 'more than ' + MAX_TRACKS + ' tracks');

  // Each track stands alone: a bad one is reported, the rest go in.
  const { accepted, rejected } = partitionTracks(feed.tracks, feedSchema);

  // A replace-all that would empty the feed because every track was refused
  // is almost certainly a broken push; refuse it rather than clear the feed.
  if (feed.mode === 'replace-all' && feed.tracks.length > 0 && accepted.length === 0) {
    return json({ error: 'every track was rejected; nothing changed', rejected }, 422);
  }

  const feedHash = await sha256Hex(raw);
  const idempotencyKey = (req.headers.get('Idempotency-Key') || feedHash).slice(0, 128);

  const result = await db.ingest({
    userId: who.userId,
    tokenId: who.tokenId,
    idempotencyKey,
    feedHash,
    mode: feed.mode,
    tracks: accepted,
    rejected,
  });
  return json(result);
}

const iso = (v) => (v == null ? null : new Date(v).toISOString());

/** Table rows -> crates-state/v1. */
export function toState(rows, since, now = new Date()) {
  return {
    schema: 'crates-state/v1',
    generated_at: now.toISOString(),
    since: since || null,
    evaluation: rows.evaluation.map((r) => ({ track_id: r.track_id, state: r.state, at: iso(r.at) })),
    cues: rows.cues.map((r) => ({
      track_id: r.track_id,
      sec: Number(r.sec),
      label: r.label,
      at: iso(r.at),
      source_platform: r.source_platform ?? null,
      source_id: r.source_id ?? null,
      confidence: r.confidence == null ? null : Number(r.confidence),
      deleted_at: iso(r.deleted_at),
    })),
    signals: rows.signals.map((r) => ({
      track_id: r.track_id,
      plays: r.plays,
      completions: r.completions,
      replays: r.replays,
      cue_marks: r.cue_marks,
      early_skips: r.early_skips || [],
      seek_skips: r.seek_skips || [],
      dismissed_at: iso(r.dismissed_at),
      at: iso(r.updated_at),
    })),
    sets: rows.sets.map((r) => ({ view: r.view, track_ids: r.track_ids || [], at: iso(r.updated_at) })),
  };
}

/** GET crates-state?since=<iso> */
export async function handleState(req, db) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'GET') return fail(405, 'GET only');

  const who = await authenticate(req, db);
  if (who instanceof Response) return who;
  const denied = needs(who, 'state:read');
  if (denied) return denied;

  const sinceRaw = new URL(req.url).searchParams.get('since');
  let since = null;
  if (sinceRaw) {
    const t = new Date(sinceRaw);
    if (isNaN(t.getTime())) return fail(400, 'since is not a time', 'use RFC 3339, for example 2026-12-26T09:00:00Z');
    since = t.toISOString();
  }
  const rows = await db.state(who.userId, since);
  return json(toState(rows, since));
}

/** DELETE crates-sync[?state=1] */
export async function handleSync(req, db) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'DELETE') return fail(405, 'DELETE only');

  const who = await authenticate(req, db);
  if (who instanceof Response) return who;
  const denied = needs(who, 'ingest:write');
  if (denied) return denied;

  // An agent can take back what it synced. Only the owner, signed in, can
  // also erase their own evaluation, cues, signals and Set order.
  const wantsState = new URL(req.url).searchParams.get('state') === '1';
  if (wantsState && who.kind !== 'owner') return fail(403, 'only the signed-in owner can delete state');

  return json(await db.deleteSynced(who.userId, wantsState));
}
