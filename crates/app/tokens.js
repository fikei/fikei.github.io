// Crate: sync tokens in Connections. A token is made here, in the owner's
// browser, shown once, and stored only as its sha256 (DECISIONS.md,
// 2026-12-26). The owner can revoke one; nothing else about it can change.
import { db } from './config.js';

const $ = (id) => document.getElementById(id);
const PREFIX = 'crsync_';

export function randomToken() {
  const bytes = new Uint8Array(24); // 24 bytes -> 32 base64url characters
  crypto.getRandomValues(bytes);
  const b64 = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return PREFIX + b64;
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function setupTokens({ userId, trackCount, updated }) {
  const note = (text) => {
    $('tokenNote').textContent = text || '';
    $('tokenNote').hidden = !text;
  };

  async function render() {
    const { data, error } = await db().from('crates_sync_tokens')
      .select('id, label, prefix, created_at, last_used_at')
      .is('revoked_at', null)
      .order('created_at', { ascending: false });
    if (error) { note('Tokens could not be loaded. ' + error.message); return; }
    $('connMuseStatus').textContent = data.length ? 'Connected' : 'Not connected';
    $('connMuseMeta').textContent = trackCount + ' tracks · ' + updated;
    $('tokenList').innerHTML = data.map((t) =>
      '<div class="tokenRow"><span>' + esc(t.label) + ' · ' + esc(PREFIX + t.prefix) + '… · ' +
      (t.last_used_at ? 'used ' + day(t.last_used_at) : 'never used') +
      '</span><button class="connAction" data-revoke="' + esc(t.id) + '">Revoke</button></div>').join('');
    $('tokenList').querySelectorAll('[data-revoke]').forEach((b) => {
      b.onclick = async () => {
        if (!b.dataset.armed) {
          b.dataset.armed = '1';
          b.textContent = 'Confirm revoke?';
          setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = 'Revoke'; } }, 4000);
          return;
        }
        const res = await db().from('crates_sync_tokens')
          .update({ revoked_at: new Date().toISOString() }).eq('id', b.dataset.revoke);
        note(res.error ? 'The token could not be revoked. ' + res.error.message : '');
        render();
      };
    });
  }

  $('tokenNew').onclick = async () => {
    note('');
    const raw = randomToken();
    const { error } = await db().from('crates_sync_tokens').insert({
      user_id: userId,
      label: 'Muse',
      token_hash: await sha256Hex(raw),
      prefix: raw.slice(PREFIX.length, PREFIX.length + 8),
    });
    if (error) { note('The token could not be made. ' + error.message); return; }
    $('tokenRaw').textContent = raw;
    $('tokenOnce').hidden = false;
    $('tokenNew').hidden = true;
    render();
  };

  $('tokenCopy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('tokenRaw').textContent);
      $('tokenCopy').textContent = 'Copied';
    } catch {
      note('Copy failed. Select the token and copy it by hand.');
    }
  };

  $('tokenDone').onclick = () => {
    $('tokenRaw').textContent = '';
    $('tokenOnce').hidden = true;
    $('tokenNew').hidden = false;
    $('tokenCopy').textContent = 'Copy';
  };

  render();
}
