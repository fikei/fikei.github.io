// Copies the code the Edge Functions share with the app into
// supabase/functions/_shared/crates/, because a deployed function can only
// import from inside supabase/functions/.
// Run after changing crates/app/validate.js or crates/schema/feed-v1.json:
//   node crates/tools/sync-shared.mjs
// crates/tests/shared-copies.test.mjs fails when the copies are stale.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const here = (p) => new URL(p, import.meta.url);
const out = here('../../supabase/functions/_shared/crates/');
mkdirSync(out, { recursive: true });

export function feedSchemaModule() {
  const schema = JSON.parse(readFileSync(here('../schema/feed-v1.json'), 'utf8'));
  return '// Generated from crates/schema/feed-v1.json by crates/tools/sync-shared.mjs.\n' +
    '// Do not edit; edit the schema and run the tool.\n' +
    'export const feedSchema = ' + JSON.stringify(schema, null, 2) + ';\n';
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  writeFileSync(new URL('validate.js', out), readFileSync(here('../app/validate.js')));
  writeFileSync(new URL('feed-schema.js', out), feedSchemaModule());
  console.log('synced validate.js and feed-schema.js');
}
