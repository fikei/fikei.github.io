// The Edge Functions carry copies of the validator and the feed schema.
// This fails when a copy is stale. Fix: node crates/tools/sync-shared.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { feedSchemaModule } from '../tools/sync-shared.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const shared = '../../supabase/functions/_shared/crates/';

test('the functions use the same validator as the app', () => {
  assert.equal(read(shared + 'validate.js'), read('../app/validate.js'));
});

test('the functions use the same feed schema as crates/schema/feed-v1.json', () => {
  assert.equal(read(shared + 'feed-schema.js'), feedSchemaModule());
});

test('no service-role key appears anywhere under crates/', () => {
  const dir = new URL('../app/', import.meta.url);
  const files = readdirSync(dir).map((n) => '../app/' + n).concat('../index.html');
  assert.ok(files.length > 5);
  for (const f of files) {
    const text = read(f);
    assert.doesNotMatch(text, /service_role|SERVICE_ROLE|sb_secret_/, f);
    for (const jwt of text.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g) || []) {
      const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
      assert.equal(payload.role, 'anon', f + ' carries a key that is not the publishable one');
    }
  }
});
