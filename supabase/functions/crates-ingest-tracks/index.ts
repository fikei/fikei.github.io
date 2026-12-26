// Supabase Edge Function: crates-ingest-tracks
// POST a crates-feed/v1; sync token (ingest:write) or the owner's session.
// Contract: crates/IO-CONTRACT.md section 2. The logic is in
// ../_shared/crates/handlers.js so it can be tested without Deno
// (crates/tests/api.test.mjs).

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { handleIngest } from '../_shared/crates/handlers.js';
import { serveWith } from '../_shared/crates/db.ts';

const VERSION = '0.1.0';
console.log(`[crates-ingest-tracks] v${VERSION} - first release (Brief 001)`);

serve(serveWith('crates-ingest-tracks', handleIngest));
