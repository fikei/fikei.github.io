// The synced store and the feed adapter.
// Run: node --test "crates/tests/*.test.mjs"

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  KEYS, blobsFromRows, diffEvaluation, diffCues, diffSignals, diffOrder, compact, createStore,
} from '../app/store.js';
import { fromFeed, toFeed, fromRow, toCamelot } from '../app/adapt.js';
import { validate, partitionTracks } from '../app/validate.js';

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const feedSchema = load('../schema/feed-v1.json');
const feed = load('../schema/fixtures/feed.example.json');
const NOW = '2026-12-26T10:00:00.000Z';

function memoryDevice() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
}

/** A store with a recording `send` and manual timers. */
function harness({ failFirst = 0, device = memoryDevice() } = {}) {
  const sent = [];
  const status = [];
  const queue = [];
  let failures = failFirst;
  const timers = {
    setTimeout: (fn) => { queue.push(fn); return queue.length; },
    clearTimeout: (id) => { queue[id - 1] = null; },
  };
  const store = createStore({
    userId: 'u1', device, timers, delay: 0,
    onStatus: (s, n) => status.push([s, n]),
    send: async (table, rows, onConflict) => {
      if (failures > 0) { failures--; throw new Error('offline'); }
      sent.push({ table, rows, onConflict });
    },
  });
  const tick = async () => { const fns = queue.splice(0).filter(Boolean); for (const fn of fns) await fn(); };
  return { store, sent, status, tick, device };
}

test('evaluation: a new state, a changed state and an undo each become one row', () => {
  const before = { a: { s: 'keep', at: '1' }, b: { s: 'maybe', at: '1' } };
  const after = { a: { s: 'skip', at: '2' }, c: { s: 'review', at: '2' } };
  assert.deepEqual(diffEvaluation(before, after, NOW), [
    { table: 'crates_evaluation', row: { track_id: 'a', state: 'skip', at: '2' } },
    { table: 'crates_evaluation', row: { track_id: 'c', state: 'review', at: '2' } },
    { table: 'crates_evaluation', row: { track_id: 'b', state: null, at: NOW } },
  ]);
  assert.deepEqual(diffEvaluation(after, after, NOW), []);
});

test('cues: an added cue carries its source; a removed cue is marked deleted, not dropped', () => {
  const cue = { sec: 62.4, label: 'Drop', at: '1', sp: 'youtube', sid: 'abc' };
  const added = diffCues({}, { a: [cue] }, NOW);
  assert.deepEqual(added[0].row, {
    track_id: 'a', sec: 62.4, label: 'Drop', at: '1', source_platform: 'youtube', source_id: 'abc', deleted_at: null,
  });
  const removed = diffCues({ a: [cue] }, {}, NOW);
  assert.equal(removed.length, 1);
  assert.equal(removed[0].row.deleted_at, NOW);
  assert.deepEqual(diffCues({ a: [cue] }, { a: [{ ...cue }] }, NOW), []);
});

test('signals: only a track whose counters moved is sent, as whole counters', () => {
  const s = { plays: 1, completions: 0, replays: 0, cueMarks: 0, earlySkips: [], seekSkips: [], dismissedAt: 0 };
  const ops = diffSignals({ a: s, b: s }, { a: s, b: { ...s, plays: 2, dismissedAt: Date.parse(NOW) } });
  assert.equal(ops.length, 1);
  assert.deepEqual(ops[0].row, {
    track_id: 'b', plays: 2, completions: 0, replays: 0, cue_marks: 0, early_skips: [], seek_skips: [], dismissed_at: NOW,
  });
});

test('Set order: a reset is an empty list', () => {
  assert.deepEqual(diffOrder({ all: ['a', 'b'] }, {}), [{ table: 'crates_sets', row: { view: 'all', track_ids: [] } }]);
  assert.deepEqual(diffOrder({}, { 'c:UKG & Breaks': ['a'] }),
    [{ table: 'crates_sets', row: { view: 'c:UKG & Breaks', track_ids: ['a'] } }]);
});

test('compact keeps the last write to each row', () => {
  const ops = [
    { table: 'crates_evaluation', row: { track_id: 'a', state: 'keep' } },
    { table: 'crates_sets', row: { view: 'all', track_ids: ['a'] } },
    { table: 'crates_evaluation', row: { track_id: 'a', state: 'skip' } },
  ];
  assert.deepEqual(compact(ops).map((o) => o.row.state || o.row.view), ['all', 'skip']);
});

test('rows -> blobs -> rows is lossless for what the screens use', () => {
  const rows = {
    evaluation: [{ track_id: 'a', state: 'keep', at: NOW }, { track_id: 'gone', state: null, at: NOW }],
    cues: [
      { track_id: 'a', sec: '62.4', label: 'Drop', at: NOW, source_platform: 'youtube', source_id: 'abc', deleted_at: null },
      { track_id: 'a', sec: '10.0', label: 'Intro', at: NOW, deleted_at: NOW },
    ],
    signals: [{ track_id: 'a', plays: 3, completions: 1, replays: 2, cue_marks: 1, early_skips: [{ sec: 4 }], seek_skips: [], dismissed_at: null }],
    sets: [{ view: 'all', track_ids: ['a'] }, { view: 'g:Pop', track_ids: [] }],
  };
  const blobs = blobsFromRows(rows);
  assert.deepEqual(Object.keys(blobs[KEYS.evaluation]), ['a']);
  assert.equal(blobs[KEYS.cues].a.length, 1);
  assert.deepEqual(Object.keys(blobs[KEYS.order]), ['all']);
  assert.deepEqual(diffEvaluation({}, blobs[KEYS.evaluation], NOW)[0].row, { track_id: 'a', state: 'keep', at: NOW });
  assert.equal(diffCues({}, blobs[KEYS.cues], NOW)[0].row.source_id, 'abc');
  assert.equal(diffSignals({}, blobs[KEYS.signals])[0].row.early_skips[0].sec, 4);
});

test('store: a write is sent once, scoped to the user, with the right conflict key', async () => {
  const { store, sent, tick, status } = harness();
  store.prime({});
  store.setItem(KEYS.evaluation, JSON.stringify({ a: { s: 'keep', at: NOW } }));
  assert.equal(store.pendingCount(), 1);
  await tick();
  assert.deepEqual(sent, [{
    table: 'crates_evaluation', onConflict: 'user_id,track_id',
    rows: [{ track_id: 'a', state: 'keep', at: NOW, user_id: 'u1' }],
  }]);
  assert.equal(store.pendingCount(), 0);
  assert.deepEqual(status.map((s) => s[0]), ['saving', 'saved']);
  assert.equal(JSON.parse(store.getItem(KEYS.evaluation)).a.s, 'keep');
});

test('store: writing the same value again sends nothing', async () => {
  const { store, sent, tick } = harness();
  store.prime({ evaluation: [{ track_id: 'a', state: 'keep', at: NOW }] });
  store.setItem(KEYS.evaluation, store.getItem(KEYS.evaluation));
  await tick();
  assert.equal(sent.length, 0);
});

test('store: a failed send keeps the change, says so, and retries', async () => {
  const { store, sent, tick, status } = harness({ failFirst: 1 });
  store.prime({});
  store.setItem(KEYS.cues, JSON.stringify({ a: [{ sec: 5, label: 'Intro', at: NOW }] }));
  await tick();
  assert.equal(sent.length, 0);
  assert.equal(store.pendingCount(), 1);
  assert.equal(status.at(-1)[0], 'error');
  await tick();
  assert.equal(sent.length, 1);
  assert.equal(store.pendingCount(), 0);
});

test('store: unsent changes survive a reload and go out first', async () => {
  const device = memoryDevice();
  const first = harness({ failFirst: 99, device });
  first.store.prime({});
  first.store.setItem(KEYS.evaluation, JSON.stringify({ a: { s: 'skip', at: NOW } }));
  await first.tick();
  assert.equal(first.sent.length, 0);

  const second = harness({ device });
  assert.equal(second.store.pendingCount(), 1);
  await second.store.flush();
  assert.equal(second.sent[0].rows[0].state, 'skip');
  assert.equal(second.store.pendingCount(), 0);
});

test('store: other keys stay on the device, per user', () => {
  const { store, sent, device } = harness();
  store.setItem('reel-dig-vid-opacity-v1', '0.45');
  assert.equal(store.getItem('reel-dig-vid-opacity-v1'), '0.45');
  assert.equal(device.getItem('crate:u1:reel-dig-vid-opacity-v1'), '0.45');
  assert.equal(sent.length, 0);
});

test('adapter: a feed track becomes the shape the screens read', () => {
  const t = fromFeed(feed.tracks[0]);
  assert.equal(t.id, feed.tracks[0].id);
  assert.deepEqual([t.a, t.t, t.g, t.sg, t.bpm, t.cam, t.rel, t.added],
    ['Example Artist', 'Night Bus (Dub)', 'Electronic & DJ', 'UKG & Breaks', 134, '8A', '2025-03-28', '2026-12-25']);
  assert.equal(t.yt, 'EXAMPLE0001');
  assert.equal(t.sp, 'EXAMPLE1');
  assert.deepEqual(t.reels, [{ author: '@example_selector', url: 'https://www.instagram.com/reel/EXAMPLE1/' }]);
  assert.equal(t.acq, 'purchasable');
  assert.equal(t.dl, null);
  assert.equal(t.q, false);

  const owned = fromFeed(feed.tracks[1]);
  assert.equal(owned.dl, 'Second Example - Low Tide.flac');
  assert.equal(owned.sg, null);
  assert.deepEqual(owned.spl, [{ name: 'Deeper', url: 'https://open.spotify.com/playlist/EXAMPLE2', position: 37 }]);
  assert.equal(owned.senders.length, 1);
  assert.equal(fromFeed(feed.tracks[2]).q, true);
  assert.equal(fromFeed(feed.tracks[2]).p, 'not_found');
});

test('adapter: a table row uses the row id', () => {
  assert.equal(fromRow({ id: 'row-id', data: feed.tracks[0] }).id, 'row-id');
});

test('adapter: a prototype track becomes a valid feed track and comes back the same', () => {
  const proto = {
    a: 'Example Artist', t: 'Night Bus (Dub)', g: 'Electronic & DJ', sg: 'UKG & Breaks', p: 'spotify',
    pl: 'Example List', q: false, sp: 'EXAMPLE1', yt: 'EXAMPLE0001', official: true,
    tu: 'https://open.spotify.com/track/EXAMPLE1', links: [], buy: [{ label: 'Free download', url: 'https://example.com/gate' }],
    acq: 'free download (gate)', price: null, dl: null,
    reels: [{ author: '@example_selector', url: 'https://www.instagram.com/reel/EXAMPLE1/' }],
    bpm: 134, key: '8A', cam: '8A', rel: '2025', added: '2026-12-25',
    sources: [
      { platform: 'youtube', url: 'https://www.youtube.com/watch?v=EXAMPLE0001', id: 'EXAMPLE0001', playable: 'full', buy: false, download: false },
      { platform: 'spotify', url: 'https://open.spotify.com/track/EXAMPLE1', id: 'EXAMPLE1', playable: 'full', buy: false, download: false },
    ],
    why: 'Named on screen.',
    spl: [{ name: 'Set', url: 'https://open.spotify.com/playlist/EXAMPLE', position: 15 }],
  };
  const f = toFeed(proto);
  assert.deepEqual(validate(f, feedSchema.$defs.track, feedSchema), []);
  assert.equal(f.id, 'Example Artist|Night Bus (Dub)');
  assert.equal(f.sources[1].playable, 'preview', 'Spotify is preview tier');
  assert.equal(f.best_playable.platform, 'youtube');
  assert.deepEqual(f.ownership, { status: 'free' });
  assert.equal(f.best_download.kind, 'free');

  const back = fromFeed(f);
  for (const k of ['a', 't', 'g', 'sg', 'q', 'sp', 'yt', 'bpm', 'cam', 'rel', 'added', 'why', 'pl', 'reels', 'spl', 'dl']) {
    assert.deepEqual(back[k], proto[k], k);
  }
  assert.equal(back.acq, 'free download');
});

test('adapter: a prototype track with no recorded discovery is rejected, not given invented provenance', () => {
  const bare = toFeed({ a: 'A', t: 'T', sources: [], reels: [] });
  assert.deepEqual(bare.provenance.discovered, []);
  assert.equal(partitionTracks([bare], feedSchema).rejected.length, 1);
});

test('adapter: keys written as notes become Camelot; an unreadable key becomes null, never a guess', () => {
  const cases = { '8A': '8A', '12b': '12B', 'F Maj': '7B', 'B Min': '10A', 'C# (3B)': '3B', 'Am': '8A', 'F#m': '11A',
    'Db': '3B', 'Bb minor': '3A', 'C major': '8B', 'H': null, '': null, '13A': null, 'open': null };
  for (const [k, want] of Object.entries(cases)) assert.equal(toCamelot(k), want, k);
  const f = toFeed({ a: 'A', t: 'T', cam: 'F Maj', key: 'F Maj', pl: 'List', sources: [], reels: [] });
  assert.equal(f.key_camelot, '7B');
  assert.equal(f.key, 'F Maj');
  assert.equal(fromFeed(f).cam, '7B');
  assert.equal(toFeed({ a: 'A', t: 'T', cam: '8A', pl: 'L', sources: [], reels: [] }).key, undefined);
});
