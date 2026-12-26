// Crate: the Supabase side of the `db` port in handlers.js.
// The service-role key is read from the function's environment and never
// leaves it. Every query below is scoped by the user id that authenticate()
// resolved from the sync token or the owner's session.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.97.0';

export function supabaseDb() {
  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const must = <T>(res: { data: T; error: { message: string } | null }): T => {
    if (res.error) throw new Error(res.error.message);
    return res.data;
  };

  return {
    async verifyToken(hash: string) {
      const rows = must(await admin.rpc('crates_sync_token_verify', { p_hash: hash })) as
        | { user_id: string; token_id: string; scopes: string[] }[]
        | null;
      return rows && rows.length ? rows[0] : null;
    },

    async userFromJwt(jwt: string) {
      const { data, error } = await admin.auth.getUser(jwt);
      return error || !data?.user ? null : data.user.id;
    },

    async ingest(a: {
      userId: string;
      tokenId: string | null;
      idempotencyKey: string;
      feedHash: string;
      mode: string;
      tracks: unknown[];
      rejected: unknown[];
    }) {
      return must(
        await admin.rpc('crates_ingest', {
          p_user_id: a.userId,
          p_token_id: a.tokenId,
          p_idempotency_key: a.idempotencyKey,
          p_feed_hash: a.feedHash,
          p_mode: a.mode,
          p_tracks: a.tracks,
          p_rejected: a.rejected,
        }),
      );
    },

    async state(userId: string, since: string | null) {
      const read = async (table: string) => {
        let q = admin.from(table).select('*').eq('user_id', userId).order('updated_at', { ascending: true });
        if (since) q = q.gt('updated_at', since);
        return must(await q) as Record<string, unknown>[];
      };
      const [evaluation, cues, signals, sets] = await Promise.all([
        read('crates_evaluation'),
        read('crates_cues'),
        read('crates_signals'),
        read('crates_sets'),
      ]);
      return { evaluation, cues, signals, sets };
    },

    async deleteSynced(userId: string, includeState: boolean) {
      return must(
        await admin.rpc('crates_delete_synced', { p_user_id: userId, p_include_state: includeState }),
      );
    },
  };
}

/** Wrap a handler: unexpected faults become a 500 with no detail leaked. */
export function serveWith(
  name: string,
  handler: (req: Request, db: ReturnType<typeof supabaseDb>) => Promise<Response>,
) {
  return async (req: Request) => {
    try {
      return await handler(req, supabaseDb());
    } catch (e) {
      console.error(`[${name}] ${(e as Error).message}`);
      return new Response(JSON.stringify({ error: 'internal error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }
  };
}
