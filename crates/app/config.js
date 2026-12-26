// Crate: where the data lives. Both values are public by design: the
// publishable key only lets a signed-in owner reach their own rows through
// row-level security. A service-role key never appears in this repository.
export const SUPABASE_URL = 'https://yfhudwakpgzswiylhfbh.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlmaHVkd2FrcGd6c3dpeWxoZmJoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njk4MTE3ODYsImV4cCI6MjA4NTM4Nzc4Nn0.bemC-CPA2vkoM5P4P-tmsPQ1RPr4ifPa5iginUXPKLI';
export const FUNCTIONS_URL = SUPABASE_URL + '/functions/v1';

let client = null;

/** The one Supabase client for the page. */
export function db() {
  if (!client) {
    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { detectSessionInUrl: true, persistSession: true, autoRefreshToken: true },
    });
  }
  return client;
}
