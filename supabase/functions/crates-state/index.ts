// Supabase Edge Function: crates-state
// GET evaluation, cues, signals and Set order as crates-state/v1; sync token (state:read) or the owner's session.
// Contract: crates/IO-CONTRACT.md section 2. The logic is in
// ../_shared/crates/handlers.js so it can be tested without Deno
// (crates/tests/api.test.mjs).

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { handleState } from '../_shared/crates/handlers.js';
import { serveWith } from '../_shared/crates/db.ts';

const VERSION = '0.1.0';
console.log(`[crates-state] v${VERSION} - first release (Brief 001)`);

serve(serveWith('crates-state', handleState));
