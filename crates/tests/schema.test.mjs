// Contract tests for the feed and state schemas.
// Run: node --test "crates/tests/*.test.mjs"

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validate, partitionTracks, describe } from '../app/validate.js';

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const feedSchema = load('../schema/feed-v1.json');
const stateSchema = load('../schema/state-v1.json');
const feed = load('../schema/fixtures/feed.example.json');
const state = load('../schema/fixtures/state.example.json');

const clone = (v) => JSON.parse(JSON.stringify(v));

test('the feed fixture is a valid crates-feed/v1', () => {
  assert.deepEqual(validate(feed, feedSchema), []);
});

test('the state fixture is a valid crates-state/v1', () => {
  assert.deepEqual(validate(state, stateSchema), []);
});

test('a feed with another schema name is refused', () => {
  const bad = clone(feed);
  bad.schema = 'crates-feed/v2';
  assert.match(describe(validate(bad, feedSchema)), /schema must be "crates-feed\/v1"/);
});

test('a feed needs a known mode', () => {
  const bad = clone(feed);
  bad.mode = 'append';
  assert.equal(validate(bad, feedSchema).length, 1);
});

test('a track without provenance is rejected and reported, never stored bare', () => {
  const bad = clone(feed.tracks);
  delete bad[0].provenance;
  const { accepted, rejected } = partitionTracks(bad, feedSchema);
  assert.equal(accepted.length, 2);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].id, feed.tracks[0].id);
  assert.match(rejected[0].reason, /provenance is required/);
});

test('provenance with no discovery entry is rejected', () => {
  const bad = clone(feed.tracks);
  bad[1].provenance.discovered = [];
  const { rejected } = partitionTracks(bad, feedSchema);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].reason, /needs at least 1 item/);
});

test('a repeated id is rejected the second time', () => {
  const twice = clone(feed.tracks).concat(clone(feed.tracks[0]));
  const { accepted, rejected } = partitionTracks(twice, feedSchema);
  assert.equal(accepted.length, 3);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].index, 3);
  assert.match(rejected[0].reason, /more than once/);
});

test('a Camelot key outside 1A to 12B is rejected', () => {
  const bad = clone(feed.tracks);
  bad[0].key_camelot = '13A';
  const { rejected } = partitionTracks(bad, feedSchema);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].reason, /key_camelot/);
});

test('an unknown property on a track is accepted (additive change)', () => {
  const more = clone(feed.tracks);
  more[0].energy = 0.8;
  more[0].provenance.discovered[0].clip = { start_sec: 61, end_sec: 76, confidence: 0.9 };
  assert.equal(partitionTracks(more, feedSchema).rejected.length, 0);
});

test('a track that is not an object is rejected with a null id', () => {
  const { rejected } = partitionTracks(['nope'], feedSchema);
  assert.deepEqual(rejected.map((r) => r.id), [null]);
});

test('an evaluation state outside the list is refused', () => {
  const bad = clone(state);
  bad.evaluation[0].state = 'love';
  assert.equal(validate(bad, stateSchema).length, 1);
});

test('fixtures carry no real addresses (public repository)', () => {
  const text = JSON.stringify(feed) + JSON.stringify(state);
  const urls = text.match(/https?:\/\/[^"\\]+/g) || [];
  urls.forEach((u) => assert.match(u, /EXAMPLE|example/, u));
});
