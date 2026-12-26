// The real page (crates/index.html) and the real screens (crates/app/app.js)
// in jsdom, on the example feed, with the real synced store and a recording
// `send`. Covers Brief 001's "Inbox -> Keep -> Crates flow" and that what
// the owner does reaches the tables the state API reads.
// Needs jsdom, which is not a dependency of this repository; install once:
//
//   npm install --no-save --prefix crates/tests jsdom @electric-sql/pglite
//
// Playback itself (embeds, audio) is not exercised: jsdom plays nothing.
// Run: node --test "crates/tests/*.test.mjs"

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromFeed } from '../app/adapt.js';
import { createStore, KEYS } from '../app/store.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const feed = JSON.parse(read('../schema/fixtures/feed.example.json'));

let JSDOM = null;
try {
  ({ JSDOM } = await import('jsdom'));
} catch { /* skipped below */ }
const skip = JSDOM ? false : 'jsdom is not installed (see the top of this file)';

/** Open the page with these feed tracks and state rows. */
export function open(tracks, rows = {}) {
  const html = read('../index.html').replace(/<script[\s\S]*?<\/script>/g, '');
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://ctrl.rodeo/crates/' });
  const { window } = dom;
  const sent = [];
  const errors = [];
  window.addEventListener('error', (e) => errors.push(e.message));
  const device = new Map();
  const store = createStore({
    userId: 'u1',
    delay: 0,
    device: { getItem: (k) => (device.has(k) ? device.get(k) : null), setItem: (k, v) => device.set(k, String(v)) },
    send: async (table, r) => { sent.push(...r.map((row) => ({ table, ...row }))); },
  });
  store.prime(rows);
  window.D = { tracks: tracks.map(fromFeed), updated: 'Dec 26, 2026' };
  window.CrateStore = store;
  window.document.getElementById('app').hidden = false;
  window.eval(read('../app/app.js'));
  const $ = (id) => window.document.getElementById(id);
  const rowsShown = () => [...window.document.querySelectorAll('#list .row .ti')].map((e) => e.textContent);
  return { window, $, rowsShown, sent, store, errors };
}

let page;
before(() => {
  if (skip) return;
  page = open(feed.tracks);
});

test('the page starts without a script error', { skip }, () => {
  assert.deepEqual(page.errors, []);
});

test('Inbox is the landing view and lists unreviewed tracks; a quarantined track is held out', { skip }, () => {
  assert.equal(page.$('tabInbox').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(page.rowsShown().sort(), ['Low Tide', 'Night Bus (Dub)']);
  assert.equal(page.$('inboxCount').textContent, '2');
  assert.equal(page.$('cratesCount').textContent, '0');
});

test('an Inbox row is minimal: play, title, artist, quiet BPM and Camelot, and nothing about source or ownership', { skip }, () => {
  const row = [...page.window.document.querySelectorAll('#list .row')]
    .find((r) => r.textContent.includes('Night Bus'));
  assert.match(row.querySelector('.rowmain').getAttribute('aria-label'), /^Play Night Bus \(Dub\) by Example Artist$/);
  assert.equal(row.querySelector('.bpmcol').textContent, '134');
  assert.equal(row.querySelector('.keycol').textContent, '8A');
  const text = row.textContent;
  for (const word of ['youtube', 'YouTube', 'Bandcamp', 'Purchasable', 'instagram', '@example_selector', 'Buy', 'FLAC']) {
    assert.ok(!text.includes(word), 'row shows ' + word);
  }
});

test('Keep moves a track from the Inbox to Crates and is saved', { skip }, async () => {
  const menu = [...page.window.document.querySelectorAll('#list .rowmenu')]
    .find((b) => b.getAttribute('aria-label').includes('Night Bus'));
  menu.click();
  assert.equal(page.$('rowMenu').hidden, false);
  const labels = [...page.$('rowMenuBody').querySelectorAll('button')].map((b) => b.textContent);
  assert.deepEqual(labels.slice(0, 4), ['Full view', 'Keep', 'Remove', 'Review']);
  page.$('rowMenuBody').querySelector('[data-rm="keep"]').click();

  assert.deepEqual(page.rowsShown(), ['Low Tide']);
  assert.equal(page.$('inboxCount').textContent, '1');
  assert.equal(page.$('cratesCount').textContent, '1');

  page.$('tabCrates').click();
  assert.deepEqual(page.rowsShown(), ['Night Bus (Dub)']);

  await page.store.flush();
  const saved = page.sent.filter((r) => r.table === 'crates_evaluation');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].track_id, feed.tracks[0].id);
  assert.equal(saved[0].state, 'keep');
  assert.equal(saved[0].user_id, 'u1');
});

test('Review sends a kept track back to the Inbox; Undo restores it', { skip }, async () => {
  const kept = page.window.T.find((t) => t.id === feed.tracks[0].id);
  page.window.setEval(kept, 'review');
  page.$('tabInbox').click();
  assert.ok(page.rowsShown().includes('Night Bus (Dub)'));
  page.$('undoEval').click();
  assert.ok(!page.rowsShown().includes('Night Bus (Dub)'));
  await page.store.flush();
  const states = page.sent.filter((r) => r.table === 'crates_evaluation').map((r) => r.state);
  assert.deepEqual(states, ['keep', 'keep']);
});

test('Remove skips a track out of the Inbox and the Crates', { skip }, async () => {
  const t = page.window.T.find((x) => x.id === feed.tracks[1].id);
  page.window.setEval(t, 'skip');
  page.$('tabInbox').click();
  assert.deepEqual(page.rowsShown(), []);
  page.$('tabCrates').click();
  assert.deepEqual(page.rowsShown(), ['Night Bus (Dub)']);
});

test('a hot cue is saved with the track; removing it marks it deleted', { skip }, async () => {
  const t = page.window.T.find((x) => x.id === feed.tracks[0].id);
  page.window.addCue(t, 'Drop', 62.44);
  page.window.deleteCue(t, 62.4, 'Drop');
  page.window.addCue(t, 'Intro', 3);
  await page.store.flush();
  const cues = page.sent.filter((r) => r.table === 'crates_cues');
  assert.deepEqual(cues.map((c) => [c.label, c.sec, !!c.deleted_at]), [['Drop', 62.4, true], ['Intro', 3, false]]);
  const signals = page.sent.filter((r) => r.table === 'crates_signals').at(-1);
  assert.equal(signals.cue_marks, 2);
});

test('track detail holds what the row leaves out: provenance, sources, ownership', { skip }, () => {
  const t = page.window.T.find((x) => x.id === feed.tracks[0].id);
  page.window.openDetail(t);
  const text = page.$('detailBody').textContent;
  assert.match(text, /@example_selector/);
  assert.match(text, /YouTube/);
  assert.match(text, /Purchasable|Buy/);
  page.window.closeDetail();
});

test('state loaded from the server puts each track where it was left', { skip }, () => {
  const later = open(feed.tracks, {
    evaluation: [{ track_id: feed.tracks[1].id, state: 'maybe', at: '2026-12-26T09:00:00Z' }],
    cues: [{ track_id: feed.tracks[1].id, sec: 12, label: 'Intro', at: '2026-12-26T09:00:00Z' }],
    sets: [{ view: 'all', track_ids: [feed.tracks[1].id] }],
  });
  assert.deepEqual(later.errors, []);
  assert.deepEqual(later.rowsShown(), ['Night Bus (Dub)']);
  assert.equal(later.$('cratesCount').textContent, '1');
  assert.equal(later.window.cuesOf(later.window.T.find((x) => x.id === feed.tracks[1].id)).length, 1);
  assert.deepEqual(JSON.parse(later.store.getItem(KEYS.order)).all, [feed.tracks[1].id]);
  assert.equal(later.sent.length, 0, 'loading writes nothing');
});

test('an empty library starts without an error', { skip }, () => {
  const empty = open([]);
  assert.deepEqual(empty.errors, []);
  assert.equal(empty.$('inboxCount').textContent, '0');
});

test('no agent or person is named in the page or its script', { skip }, () => {
  const text = read('../index.html') + read('../app/app.js') + read('../app/boot.js') + read('../app/tokens.js');
  assert.doesNotMatch(text, /Edison|\bIan\b|fikei/);
});
