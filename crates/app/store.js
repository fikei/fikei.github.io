// Crate: the synced store. The screens read and write four JSON blobs the
// way the prototype did with localStorage (evaluation, cues, signals, Set
// order). This module keeps those blobs in memory, works out what changed on
// every write, and sends only the changes to Supabase. Unsent changes are
// kept on the device and sent first on the next load, so a closed tab or a
// dead connection loses nothing.
//
// Pure parts (rows <-> blobs, diffs) are exported for tests.

export const KEYS = {
  order: 'reel-dig-my-order-v1',
  evaluation: 'reel-dig-eval-v1',
  cues: 'reel-dig-cues-v1',
  signals: 'reel-dig-signals-v1',
};
const SYNCED = new Set(Object.values(KEYS));

const parse = (s) => {
  try {
    const v = s ? JSON.parse(s) : null;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const iso = (v) => (v ? new Date(v).toISOString() : null);
const cueKey = (c) => Number(c.sec).toFixed(1) + '|' + c.label;

// ---------- table rows -> the blobs the screens use ----------

export function blobsFromRows(rows) {
  const evaluation = {};
  (rows.evaluation || []).forEach((r) => {
    if (r.state) evaluation[r.track_id] = { s: r.state, at: iso(r.at) };
  });
  const cues = {};
  (rows.cues || []).forEach((r) => {
    if (r.deleted_at) return;
    (cues[r.track_id] = cues[r.track_id] || []).push({
      sec: Number(r.sec), label: r.label, at: iso(r.at),
      sp: r.source_platform || null, sid: r.source_id || null,
    });
  });
  const signals = {};
  (rows.signals || []).forEach((r) => {
    signals[r.track_id] = {
      plays: r.plays || 0,
      completions: r.completions || 0,
      replays: r.replays || 0,
      cueMarks: r.cue_marks || 0,
      earlySkips: r.early_skips || [],
      seekSkips: r.seek_skips || [],
      dismissedAt: r.dismissed_at ? new Date(r.dismissed_at).getTime() : 0,
    };
  });
  const order = {};
  (rows.sets || []).forEach((r) => {
    if ((r.track_ids || []).length) order[r.view] = r.track_ids;
  });
  return {
    [KEYS.evaluation]: evaluation,
    [KEYS.cues]: cues,
    [KEYS.signals]: signals,
    [KEYS.order]: order,
  };
}

// ---------- what changed between two versions of a blob ----------
// Each op is { table, row }: an upsert on that table's primary key.

export function diffEvaluation(before, after, now = new Date().toISOString()) {
  const ops = [];
  Object.keys(after).forEach((id) => {
    if (!same(before[id], after[id])) {
      ops.push({ table: 'crates_evaluation', row: { track_id: id, state: after[id].s, at: after[id].at || now } });
    }
  });
  // Undone: the row stays with a null state so the state API reports it.
  Object.keys(before).forEach((id) => {
    if (!(id in after)) ops.push({ table: 'crates_evaluation', row: { track_id: id, state: null, at: now } });
  });
  return ops;
}

export function diffCues(before, after, now = new Date().toISOString()) {
  const ops = [];
  const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
  ids.forEach((id) => {
    const was = new Map((before[id] || []).map((c) => [cueKey(c), c]));
    const is = new Map((after[id] || []).map((c) => [cueKey(c), c]));
    is.forEach((c, k) => {
      if (!was.has(k)) {
        ops.push({ table: 'crates_cues', row: {
          track_id: id, sec: Number(Number(c.sec).toFixed(1)), label: c.label, at: c.at || now,
          source_platform: c.sp || null, source_id: c.sid || null, deleted_at: null,
        } });
      }
    });
    was.forEach((c, k) => {
      if (!is.has(k)) {
        ops.push({ table: 'crates_cues', row: {
          track_id: id, sec: Number(Number(c.sec).toFixed(1)), label: c.label, at: c.at || now,
          source_platform: c.sp || null, source_id: c.sid || null, deleted_at: now,
        } });
      }
    });
  });
  return ops;
}

export function diffSignals(before, after) {
  const ops = [];
  Object.keys(after).forEach((id) => {
    const s = after[id];
    if (!s || typeof s !== 'object' || same(before[id], s)) return;
    ops.push({ table: 'crates_signals', row: {
      track_id: id,
      plays: s.plays || 0,
      completions: s.completions || 0,
      replays: s.replays || 0,
      cue_marks: s.cueMarks || 0,
      early_skips: s.earlySkips || [],
      seek_skips: s.seekSkips || [],
      dismissed_at: s.dismissedAt ? new Date(s.dismissedAt).toISOString() : null,
    } });
  });
  return ops;
}

export function diffOrder(before, after) {
  const ops = [];
  Object.keys(after).forEach((view) => {
    if (!same(before[view], after[view])) ops.push({ table: 'crates_sets', row: { view, track_ids: after[view] || [] } });
  });
  // A reset Set order is an empty list, so the state API reports the reset.
  Object.keys(before).forEach((view) => {
    if (!(view in after)) ops.push({ table: 'crates_sets', row: { view, track_ids: [] } });
  });
  return ops;
}

const DIFF = {
  [KEYS.evaluation]: diffEvaluation,
  [KEYS.cues]: diffCues,
  [KEYS.signals]: diffSignals,
  [KEYS.order]: diffOrder,
};

export const CONFLICT = {
  crates_evaluation: 'user_id,track_id',
  crates_cues: 'user_id,track_id,sec,label',
  crates_signals: 'user_id,track_id',
  crates_sets: 'user_id,view',
};

const opKey = (op) => {
  const r = op.row;
  if (op.table === 'crates_cues') return op.table + '|' + r.track_id + '|' + r.sec + '|' + r.label;
  if (op.table === 'crates_sets') return op.table + '|' + r.view;
  return op.table + '|' + r.track_id;
};

/** Later ops on the same row replace earlier ones; order is kept. */
export function compact(ops) {
  const last = new Map();
  ops.forEach((op) => { last.delete(opKey(op)); last.set(opKey(op), op); });
  return [...last.values()];
}

/**
 * @param {object} o
 * @param {(table: string, rows: object[], onConflict: string) => Promise<void>} o.send
 *        Upserts rows; rejects when the rows were not saved.
 * @param {{getItem: Function, setItem: Function}} o.device  localStorage, or a stand-in.
 * @param {string} o.userId
 * @param {(status: 'saving'|'saved'|'error', pending: number) => void} [o.onStatus]
 * @param {number} [o.delay]  Milliseconds to gather writes before sending.
 */
export function createStore({ send, device, userId, onStatus = () => {}, delay = 400, timers = globalThis }) {
  const pendingKey = 'crate-pending-v1:' + userId;
  const deviceKey = (k) => 'crate:' + userId + ':' + k;
  const blobs = {};
  let pending = [];
  let timer = null;
  let sending = null;
  let retryMs = 2000;

  try {
    const saved = JSON.parse(device.getItem(pendingKey) || '[]');
    if (Array.isArray(saved)) pending = saved;
  } catch { /* start with nothing pending */ }

  const savePending = () => {
    try { device.setItem(pendingKey, JSON.stringify(pending)); } catch { /* device storage full or off */ }
  };

  async function flush() {
    if (sending) return sending;
    if (timer) { timers.clearTimeout(timer); timer = null; }
    if (!pending.length) return undefined;
    const pendingCount = pending.length;
    const batch = compact(pending);
    onStatus('saving', batch.length);
    sending = (async () => {
      try {
        const byTable = {};
        batch.forEach((op) => (byTable[op.table] = byTable[op.table] || []).push({ ...op.row, user_id: userId }));
        for (const table of Object.keys(byTable)) {
          await send(table, byTable[table], CONFLICT[table]);
        }
        // Only what was in this batch is done; writes made meanwhile stay.
        pending = pending.slice(pendingCount);
        savePending();
        retryMs = 2000;
        onStatus('saved', pending.length);
      } catch (e) {
        onStatus('error', pending.length);
        timer = timers.setTimeout(() => { timer = null; return flush(); }, retryMs);
        retryMs = Math.min(retryMs * 2, 60000);
      } finally {
        sending = null;
      }
      if (pending.length && !timer) schedule();
    })();
    return sending;
  }

  function schedule() {
    if (timer) return;
    timer = timers.setTimeout(() => { timer = null; return flush(); }, delay);
  }

  return {
    /** Load the blobs from table rows. Call after flush() at start-up. */
    prime(rows) {
      Object.assign(blobs, blobsFromRows(rows));
    },
    getItem(key) {
      if (SYNCED.has(key)) return key in blobs ? JSON.stringify(blobs[key]) : null;
      return device.getItem(deviceKey(key));
    },
    setItem(key, value) {
      if (!SYNCED.has(key)) {
        device.setItem(deviceKey(key), value);
        return;
      }
      const before = blobs[key] || {};
      const after = parse(value);
      const ops = DIFF[key](before, after);
      blobs[key] = after;
      if (!ops.length) return;
      pending.push(...ops);
      savePending();
      schedule();
    },
    flush,
    pendingCount: () => pending.length,
    /** The four blobs, for export. */
    snapshot: () => JSON.parse(JSON.stringify(blobs)),
  };
}
