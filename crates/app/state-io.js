// Crate: state export and import. The exported file is a crates-state/v1
// (schema/state-v1.json), the same shape the state API returns, so one
// format serves backup, moving devices and the agent.
//
// Import reads two shapes:
//   1. a crates-state/v1 file;
//   2. the prototype's device state: an object keyed by the prototype's
//      storage keys ("reel-dig-eval-v1", "reel-dig-cues-v1",
//      "reel-dig-signals-v1", "reel-dig-my-order-v1"), each value the stored
//      object or its JSON text.
// Pure functions only; state-ui.js does the file and button work.

import { KEYS, blobsFromRows } from './store.js';

const clone = (v) => JSON.parse(JSON.stringify(v));

/** The four blobs the screens use -> crates-state/v1. */
export function stateFromBlobs(blobs, now = new Date()) {
  const at = now.toISOString();
  const evaluation = Object.entries(blobs[KEYS.evaluation] || {})
    .filter(([, e]) => e && e.s)
    .map(([track_id, e]) => ({ track_id, state: e.s, at: e.at || at }));
  const cues = [];
  Object.entries(blobs[KEYS.cues] || {}).forEach(([track_id, list]) => {
    (list || []).forEach((c) => cues.push({
      track_id, sec: Number(c.sec), label: c.label, at: c.at || at,
      source_platform: c.sp || null, source_id: c.sid || null, confidence: null, deleted_at: null,
    }));
  });
  const signals = Object.entries(blobs[KEYS.signals] || {})
    .filter(([, s]) => s && typeof s === 'object')
    .map(([track_id, s]) => ({
      track_id,
      plays: s.plays || 0,
      completions: s.completions || 0,
      replays: s.replays || 0,
      cue_marks: s.cueMarks || 0,
      early_skips: s.earlySkips || [],
      seek_skips: s.seekSkips || [],
      dismissed_at: s.dismissedAt ? new Date(s.dismissedAt).toISOString() : null,
      at,
    }));
  const sets = Object.entries(blobs[KEYS.order] || {})
    .filter(([, ids]) => Array.isArray(ids) && ids.length)
    .map(([view, track_ids]) => ({ view, track_ids, at }));
  const byId = (a, b) => (a.track_id || a.view).localeCompare(b.track_id || b.view);
  return {
    schema: 'crates-state/v1',
    generated_at: at,
    since: null,
    evaluation: evaluation.sort(byId),
    cues: cues.sort((a, b) => byId(a, b) || a.sec - b.sec),
    signals: signals.sort(byId),
    sets: sets.sort(byId),
  };
}

/** crates-state/v1 -> the four blobs. */
export function blobsFromState(state) {
  return blobsFromRows({
    evaluation: state.evaluation || [],
    cues: state.cues || [],
    signals: (state.signals || []).map((s) => ({ ...s })),
    sets: state.sets || [],
  });
}

const asObject = (v) => {
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
};

/**
 * Read an import file. Returns { kind, blobs } or throws an Error whose
 * message a person can act on.
 */
export function readImport(text) {
  let data;
  try {
    data = typeof text === 'string' ? JSON.parse(text) : text;
  } catch {
    throw new Error('That file is not JSON.');
  }
  if (!data || typeof data !== 'object') throw new Error('That file holds no state.');

  if (data.schema === 'crates-state/v1') {
    return { kind: 'crates-state/v1', blobs: blobsFromState(data) };
  }
  if (typeof data.schema === 'string') {
    throw new Error('This file is a ' + data.schema + '. Crate imports crates-state/v1.');
  }

  const found = Object.values(KEYS).filter((k) => k in data);
  if (!found.length) {
    throw new Error('No state found. Expected a crates-state/v1 file or the prototype\'s saved state.');
  }
  const blobs = {};
  Object.values(KEYS).forEach((k) => { blobs[k] = asObject(data[k]) || {}; });
  // The prototype kept dismissedAt as a number and cues without a source;
  // both are already the shape the screens use.
  return { kind: 'prototype', blobs };
}

/**
 * Map ids in imported blobs onto the library's ids. `tracks` is the loaded
 * library ({ id, a, t }). An id that is already a library id stays; an id
 * that is "artist|title" of a library track becomes that track's id; any
 * other id is kept as it is and counted as unmatched, so nothing is lost if
 * the track arrives later under that id.
 */
export function remapIds(blobs, tracks) {
  const ids = new Set(tracks.map((t) => t.id));
  const byName = new Map(tracks.map((t) => [t.a + '|' + t.t, t.id]));
  const unmatched = new Set();
  const map = (id) => {
    if (ids.has(id)) return id;
    if (byName.has(id)) return byName.get(id);
    unmatched.add(id);
    return id;
  };
  const out = {};
  [KEYS.evaluation, KEYS.cues, KEYS.signals].forEach((k) => {
    out[k] = {};
    Object.entries(blobs[k] || {}).forEach(([id, v]) => { out[k][map(id)] = v; });
  });
  out[KEYS.order] = {};
  Object.entries(blobs[KEYS.order] || {}).forEach(([view, list]) => {
    out[KEYS.order][view] = (list || []).map(map);
  });
  return { blobs: out, unmatched: [...unmatched] };
}

/**
 * Lay imported blobs over the current ones. For a track or view present in
 * both, the import wins; everything else stays. Returns the merged blobs and
 * how many entries the import brought.
 */
export function mergeBlobs(current, incoming) {
  const merged = {};
  const counts = {};
  const names = { evaluation: KEYS.evaluation, cues: KEYS.cues, signals: KEYS.signals, sets: KEYS.order };
  Object.entries(names).forEach(([name, k]) => {
    merged[k] = { ...clone(current[k] || {}), ...clone(incoming[k] || {}) };
    counts[name] = name === 'cues'
      ? Object.values(incoming[k] || {}).reduce((n, list) => n + (list || []).length, 0)
      : Object.keys(incoming[k] || {}).length;
  });
  return { blobs: merged, counts };
}

/** "12 evaluations, 3 cues, 40 tracks with signals, 2 Set orders" */
export function describeCounts(c) {
  const part = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  return [
    part(c.evaluation, 'evaluation', 'evaluations'),
    part(c.cues, 'cue', 'cues'),
    part(c.signals, 'track with signals', 'tracks with signals'),
    part(c.sets, 'Set order', 'Set orders'),
  ].join(', ');
}
