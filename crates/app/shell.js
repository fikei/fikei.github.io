// Crate: the static shell. Sign in by email link, then Inbox and Crates.
// The data layer arrives with the Supabase schema (Brief 001, slices 2 to 4).
import { db } from './config.js';

const VERSION = '0.1.0';
console.log(`[crates] v${VERSION} - static shell and sign-in`);

const $ = (id) => document.getElementById(id);
let view = 'inbox';

const EMPTY = {
  inbox: 'Nothing to review.',
  crates: 'No crates yet.',
};

function render(session) {
  const signedIn = !!session;
  document.body.classList.toggle('signed-out', !signedIn);
  $('gate').hidden = signedIn;
  $('shell').hidden = !signedIn;
  if (!signedIn) return;
  $('tabInbox').setAttribute('aria-pressed', String(view === 'inbox'));
  $('tabCrates').setAttribute('aria-pressed', String(view === 'crates'));
  $('empty').textContent = EMPTY[view];
}

$('tabInbox').onclick = () => { view = 'inbox'; db().auth.getSession().then(({ data }) => render(data.session)); };
$('tabCrates').onclick = () => { view = 'crates'; db().auth.getSession().then(({ data }) => render(data.session)); };

$('signin').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('email').value.trim();
  const note = $('gateNote');
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    note.textContent = 'Enter your email address.';
    return;
  }
  $('send').disabled = true;
  note.textContent = 'Sending…';
  const { error } = await db().auth.signInWithOtp({
    email,
    options: { emailRedirectTo: location.origin + location.pathname },
  });
  $('send').disabled = false;
  note.textContent = error
    ? 'The link could not be sent. ' + error.message
    : 'Check ' + email + ' for the sign-in link.';
});

$('signout').onclick = () => db().auth.signOut();

db().auth.onAuthStateChange((_event, session) => render(session));
db().auth.getSession().then(({ data }) => render(data.session));
