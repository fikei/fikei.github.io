// Crate: start-up. Sign in, load the owner's tracks and state from Supabase,
// hand them to the screens (app.js), and keep state saved as it changes.
import { db } from './config.js';
import { fromRow } from './adapt.js';
import { createStore } from './store.js';
import { setupTokens } from './tokens.js';
import { setupStateIo } from './state-ui.js';

const VERSION = '0.3.0';
console.log(`[crates] v${VERSION} - state export and import`);

const $ = (id) => document.getElementById(id);
const PAGE = 1000; // Supabase returns at most this many rows a request.

let started = false;

function showGate(note) {
  document.body.classList.add('signed-out');
  $('gate').hidden = false;
  $('app').hidden = true;
  if (note) $('gateNote').textContent = note;
}

$('signin').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('email').value.trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    $('gateNote').textContent = 'Enter your email address.';
    return;
  }
  $('send').disabled = true;
  $('gateNote').textContent = 'Sending…';
  const { error } = await db().auth.signInWithOtp({
    email,
    options: { emailRedirectTo: location.origin + location.pathname },
  });
  $('send').disabled = false;
  $('gateNote').textContent = error
    ? 'The link could not be sent. ' + error.message
    : 'Check ' + email + ' for the sign-in link.';
});

/** Every row of a table the owner can see, a page at a time. */
async function all(table, build = (q) => q) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(db().from(table).select('*')).range(from, from + PAGE - 1);
    if (error) throw new Error(table + ': ' + error.message);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

function fmtUpdated(iso) {
  if (!iso) return 'never synced';
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('could not load ' + src));
    document.body.appendChild(s);
  });
}

async function start(session) {
  if (started) return;
  started = true;
  const userId = session.user.id;
  const stamp = $('buildStamp');

  const store = createStore({
    userId,
    device: window.localStorage,
    send: async (table, rows, onConflict) => {
      const { error } = await db().from(table).upsert(rows, { onConflict });
      if (error) throw new Error(error.message);
    },
    onStatus: (status, pending) => {
      stamp.textContent = status === 'error' ? 'Not saved, retrying (' + pending + ')'
        : status === 'saving' ? 'Saving…' : '';
      stamp.classList.toggle('unsaved', status === 'error');
    },
  });

  try {
    // Changes that did not reach the server last time go first, so the
    // state read below already includes them.
    await store.flush();

    const [trackRows, evaluation, cues, signals, sets, ingests] = await Promise.all([
      all('crates_tracks', (q) => q.eq('in_feed', true).order('id')),
      all('crates_evaluation', (q) => q.order('track_id')),
      all('crates_cues', (q) => q.order('track_id')),
      all('crates_signals', (q) => q.order('track_id')),
      all('crates_sets', (q) => q.order('view')),
      db().from('crates_ingests').select('created_at').order('created_at', { ascending: false }).limit(1),
    ]);
    store.prime({ evaluation, cues, signals, sets });

    const lastPush = ingests.data && ingests.data[0] ? ingests.data[0].created_at : null;
    window.D = { tracks: trackRows.map(fromRow), updated: fmtUpdated(lastPush) };
    window.CrateStore = store;
    window.Crate = { version: VERSION, store, userId };
  } catch (e) {
    started = false;
    showGate('Your library could not be loaded. ' + e.message);
    return;
  }

  document.body.classList.remove('signed-out');
  $('gate').hidden = true;
  $('app').hidden = false;

  await loadScript('app/app.js?v=' + VERSION);

  // What the screens' own start-up cannot know.
  const n = window.D.tracks.length;
  if (!n) {
    $('list').innerHTML = '<div class="empty">No tracks yet. Open Connections, make a sync token and give it to your agent.</div>';
  }
  const setStatus = (metaId, count) => {
    const row = $(metaId) && $(metaId).closest('.connRow');
    const status = row && row.querySelector('.connStatus');
    if (status) status.textContent = count ? 'Connected' : 'Not connected';
  };
  const withSource = (p) => window.D.tracks.filter((t) => t.sources.some((s) => s.platform === p)).length;
  setStatus('connIgMeta', window.D.tracks.filter((t) => t.reels.length).length);
  setStatus('connSpMeta', withSource('spotify'));
  setStatus('connYtMeta', withSource('youtube'));
  setStatus('connScMeta', withSource('soundcloud'));

  setupTokens({ userId, trackCount: n, updated: window.D.updated });
  setupStateIo({ store, tracks: window.D.tracks });

  $('signout').onclick = async () => {
    await store.flush();
    await db().auth.signOut();
    location.reload();
  };

  // Leaving the page: send what is waiting. Anything that does not make it
  // is already kept on the device and goes out on the next load.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') store.flush();
  });
}

db().auth.onAuthStateChange((_event, session) => {
  if (session) start(session);
  else if (!started) showGate();
});
db().auth.getSession().then(({ data }) => {
  if (data.session) start(data.session);
  else showGate();
});
