// Brief 001: "Rekordbox XML export matches prototype" and "state
// export/import round-trips".
//
// The files in golden/ were written by the prototype's own, untouched script
// (Muse artifact "Reel Dig Player", build b2220) run in jsdom on the example
// feed with the state in golden/prototype-state.example.json. This test runs
// the hosted app on the same tracks and state and requires byte-identical
// exports. The same comparison on the prototype's real library (608 tracks,
// 195 in Crates) was run privately on 26 Dec 2026: identical apart from the
// lines of 6 tracks whose key the adapter converted from a note name to
// Camelot.
// Needs jsdom; see the top of ui.test.mjs.
// Run: node --test "crates/tests/*.test.mjs"

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KEYS, createStore, blobsFromRows } from '../app/store.js';
import { stateFromBlobs, blobsFromState, readImport, remapIds, mergeBlobs, describeCounts } from '../app/state-io.js';
import { validate } from '../app/validate.js';
import { fromFeed } from '../app/adapt.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const feed = JSON.parse(read('../schema/fixtures/feed.example.json'));
const stateSchema = JSON.parse(read('../schema/state-v1.json'));
const stateFixture = JSON.parse(read('../schema/fixtures/state.example.json'));
const protoState = read('./golden/prototype-state.example.json');

let open = null;
try {
  await import('jsdom');
  ({ open } = await import('./ui.test.mjs'));
} catch { /* skipped below */ }
const skip = open ? false : 'jsdom is not installed (see the top of ui.test.mjs)';

/** The hosted page, loaded with the prototype's saved state via import. */
function pageWithPrototypeState() {
  const { blobs } = readImport(protoState);
  const rows = stateFromBlobs(blobs);
  const page = open(feed.tracks, {
    evaluation: rows.evaluation, cues: rows.cues,
    signals: rows.signals.map((s) => ({ ...s })), sets: rows.sets,
  });
  page.$('tabCrates').click();
  return page;
}

test('Rekordbox XML matches the prototype, byte for byte', { skip }, () => {
  const w = pageWithPrototypeState().window;
  assert.equal(w.filtered.length, 2);
  assert.equal(w.rekordboxXml(w.filtered), read('./golden/rekordbox.example.xml'));
});

test('Rekordbox XML in Set order matches the prototype', { skip }, () => {
  const page = pageWithPrototypeState();
  page.window.document.querySelector('#orderSeg button[data-order="set"]').click();
  const xml = page.window.rekordboxXml(page.window.filtered);
  assert.equal(xml, read('./golden/rekordbox-set.example.xml'));
  assert.ok(xml.indexOf('Low Tide') < xml.indexOf('Night Bus'), 'the saved Set order is the export order');
});

test('M3U8 and the CSV manifest match the prototype', { skip }, () => {
  const w = pageWithPrototypeState().window;
  assert.equal(w.m3u8Text(w.filtered), read('./golden/playlist.example.m3u8'));
  assert.equal(w.csvText(w.filtered), read('./golden/manifest.example.csv'));
});

test('the export carries hot cues as position marks and is the same on a second run', { skip }, () => {
  const w = pageWithPrototypeState().window;
  const xml = w.rekordboxXml(w.filtered);
  assert.match(xml, /<POSITION_MARK Name="drop" Type="0" Start="62\.400" Num="1"/);
  assert.match(xml, /Tonality="8A"/);
  assert.equal(w.rekordboxXml(w.filtered), xml);
});

test('state export is a valid crates-state/v1', () => {
  const state = stateFromBlobs(blobsFromState(stateFixture), new Date('2026-12-26T10:00:00Z'));
  assert.deepEqual(validate(state, stateSchema), []);
  assert.equal(state.evaluation.length, 2);
  assert.equal(state.cues[0].source_id, 'EXAMPLE0001');
});

test('state export then import round-trips', () => {
  const now = new Date('2026-12-26T10:00:00Z');
  const first = stateFromBlobs(blobsFromState(stateFixture), now);
  const again = stateFromBlobs(readImport(JSON.stringify(first)).blobs, now);
  assert.deepEqual(again, first);
});

test('the prototype\'s saved state imports without loss', () => {
  const { kind, blobs } = readImport(protoState);
  assert.equal(kind, 'prototype');
  const state = stateFromBlobs(blobs, new Date('2026-12-26T10:00:00Z'));
  assert.deepEqual(validate(state, stateSchema), []);
  assert.deepEqual(state.evaluation.map((e) => e.state).sort(), ['keep', 'maybe']);
  assert.deepEqual(state.cues.map((c) => [c.label, c.sec]), [['intro', 3], ['drop', 62.4]]);
  assert.equal(state.signals[0].plays, 2);
  assert.deepEqual(state.sets[0].track_ids, [feed.tracks[1].id, feed.tracks[0].id]);
  // Values stored as JSON text, as localStorage holds them, read the same.
  const asText = Object.fromEntries(Object.entries(JSON.parse(protoState)).map(([k, v]) => [k, JSON.stringify(v)]));
  assert.deepEqual(readImport(JSON.stringify(asText)).blobs, blobs);
});

test('import maps artist|title onto the feed\'s ids and keeps what it cannot match', () => {
  const tracks = feed.tracks.map(fromFeed).map((t, i) => ({ ...t, id: 'feed-' + i }));
  const { blobs } = readImport(protoState);
  blobs[KEYS.evaluation]['Not In|The Feed'] = { s: 'keep', at: '2026-12-26T09:00:00.000Z' };
  const { blobs: mapped, unmatched } = remapIds(blobs, tracks);
  assert.deepEqual(Object.keys(mapped[KEYS.evaluation]).sort(), ['Not In|The Feed', 'feed-0', 'feed-1']);
  assert.deepEqual(mapped[KEYS.order].all, ['feed-1', 'feed-0']);
  assert.deepEqual(Object.keys(mapped[KEYS.cues]), ['feed-0']);
  assert.deepEqual(unmatched, ['Not In|The Feed']);
});

test('import lays over what is there: the import wins per track, the rest stays', () => {
  const current = blobsFromRows({
    evaluation: [{ track_id: 'a', state: 'skip', at: '1' }, { track_id: 'b', state: 'keep', at: '1' }],
    sets: [{ view: 'all', track_ids: ['b'] }],
  });
  const incoming = blobsFromRows({ evaluation: [{ track_id: 'a', state: 'keep', at: '2' }] });
  const { blobs, counts } = mergeBlobs(current, incoming);
  assert.equal(blobs[KEYS.evaluation].a.s, 'keep');
  assert.equal(blobs[KEYS.evaluation].b.s, 'keep');
  assert.deepEqual(blobs[KEYS.order].all, ['b']);
  assert.equal(describeCounts(counts), '1 evaluation, 0 cues, 0 tracks with signals, 0 Set orders');
});

test('an imported state is sent to the server as rows', async () => {
  const sent = [];
  const store = createStore({
    userId: 'u1', delay: 0,
    device: { getItem: () => null, setItem: () => {} },
    send: async (table, rows) => { sent.push(...rows.map((r) => ({ table, ...r }))); },
  });
  store.prime({});
  const { blobs } = mergeBlobs(store.snapshot(), readImport(protoState).blobs);
  Object.values(KEYS).forEach((k) => store.setItem(k, JSON.stringify(blobs[k])));
  await store.flush();
  const count = (t) => sent.filter((r) => r.table === t).length;
  assert.deepEqual([count('crates_evaluation'), count('crates_cues'), count('crates_signals'), count('crates_sets')], [2, 2, 1, 1]);
  assert.equal(store.pendingCount(), 0);
});

test('a file that is not state is refused with a reason', () => {
  assert.throws(() => readImport('nope'), /not JSON/);
  assert.throws(() => readImport('{"schema":"crates-feed/v1","tracks":[]}'), /crates-feed\/v1/);
  assert.throws(() => readImport('{"hello":1}'), /No state found/);
});
