/* Crate: Inbox, Crates, playback, cues, soft signals and exports.
   Ported from the Muse prototype "Reel Dig Player" (build b2220) on
   26 Dec 2026 with these changes only: data comes from window.D (boot.js
   loads it from Supabase), state goes through window.CrateStore (store.js
   syncs it), the feed id is the track identity, a cue records its source,
   and the 'h' (Heard) key is gone. Product rules live in ../PRODUCT.md,
   not here. Classic script on purpose: boot.js loads it once the data is
   ready. */
var D = window.D, T = D.tracks;
function $(id){ return document.getElementById(id); }
function esc(s){ return String(s == null ? '' : s).replace(/[&<>"]/g, function(c){
  return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }

/* ================= state ================= */
var quarOn = false, autoOn = true;
/* Inbox is the review queue (unreviewed + marked review); Crates are
   the accepted pool. Order (Newest/Set/Auto) is secondary to that, and
   BPM/Key/Genre are arrange lenses over whichever pool is showing. */
var view = 'inbox';             /* 'inbox' | 'crates' */
var orderMode = 'newest';       /* 'newest' | 'set' | 'auto' */
var lens = null, lensDir = 1;   /* null|'bpm'|'key'|'genre'|'artist'|'title'|'release' */
var pendingSeekSec = 0;
var genreSel = '';              /* '' | 'g:<genre>' | 'c:<crate>' */
var connectionsOpen = false, savedScrollY = 0;
var suppressClickUntil = 0;
T.forEach(function(t, i){ t._idx = i; });
var filtered = [], queue = [], curTrack = null, curSrc = null;
var curSource = null, curEngine = null, triedSrcs = [];
var isPlaying = false, userPaused = false, playToken = 0;
var userVol = 100;
var consecutiveSkips = 0;
var posSec = 0, durSec = 0, seeking = false;
/* The one sounding node (iframe or audio) currently in #embed. */
var curNode = null, scWidget = null, endTimer = null, spLast = null;
var ytHandshake = null, ytReadyNode = null, pausedAtSec = 0;
/* b2220 playback: no iframe_api / controller scripts at all. Every
   track is a plain embed iframe (or audio node) created synchronously
   inside the tap that asked for it, destroyed on the next track.
   YouTube starts muted-autoplay (the only autoplay iOS always
   allows); unmute is attempted once the muted roll is confirmed and
   again, in-gesture, from the bar Play tap. State/position come from
   the embed's postMessage infoDelivery, with a wall-clock fallback. */
var audioNode = null;
var needsUnmute = false, userPausedAt = 0;
var playingSince = 0, wasPlayingState = false;
var ytWatchdog = null, clockTimer = null, lastTickAt = 0;
var ytState = null, ytSawPlaying = false, ytRetriedDomain = false;
var ytBufferExtended = false, ytAutoUnmuteAt = 0, ytUnmuteSentAt = 0;
var ytMuted = null, lastInfoAt = 0, lastEnginePosAt = 0, srcWarn = false;
var posBase = 0, posBaseAt = 0;
function setDbg(){
  var d = $('dbgState');
  if (d) d.textContent = 'st:' + (ytState == null ? '–' : ytState);
}
/* Background-video opacity: 0 / .22 / .45, icon-only toggle in the
   bar, persisted like the rest of the player's state. */
var VID_LEVELS = [0.22, 0.45, 0];
var VID_KEY = 'reel-dig-vid-opacity-v1';
var vidOpacity = (function(){
  try {
    var v = parseFloat(window.CrateStore.getItem(VID_KEY));
    return VID_LEVELS.indexOf(v) >= 0 ? v : 0.22;
  } catch(e){ return 0.22; }
})();
function applyVidOpacity(){
  document.documentElement.style.setProperty(
    '--vid-opacity', String(vidOpacity));
  var b = $('vidToggle');
  if (!b) return;
  b.dataset.level = String(vidOpacity);
  b.setAttribute('aria-label', 'Background video opacity ' +
    Math.round(vidOpacity * 100) + ' percent. Tap to change');
}
function pulseVideo(){
  var bg = $('bgVideo');
  if (!bg) return;
  bg.classList.remove('settle');
  void bg.offsetWidth;      /* restart the settle animation */
  bg.classList.add('settle');
}
window.__reelDigPlayer = function(){
  return { sc: scWidget, node: curNode, needsUnmute: needsUnmute,
           platform: curSrc, track: curTrack ? curTrack.t : null };
};
/* Probe hooks: the audit sandbox blocks real embeds, so playback is
   verified by simulating the embed's own state/info messages through
   the exact handler real postMessages use, then asserting the
   playhead advances. __reelDigSimulate(state, currentTime, duration,
   muted) — call within 3s of a row tap, before the stall watchdog. */
window.__reelDigState = function(){
  return { state: ytState, posSec: posSec, durSec: durSec,
    isPlaying: isPlaying, needsUnmute: needsUnmute, platform: curSrc,
    track: curTrack ? curTrack.t : null,
    src: curNode && curNode.src ? curNode.src : null,
    allow: curNode && curNode.getAttribute
      ? curNode.getAttribute('allow') : null,
    referrerpolicy: curNode && curNode.getAttribute
      ? curNode.getAttribute('referrerpolicy') : null,
    dbg: $('dbgState') ? $('dbgState').textContent : null,
    tCur: $('tCur') ? $('tCur').textContent : null };
};
window.__reelDigSimulate = function(state, currentTime, duration, muted){
  if (curSrc !== 'youtube') return null;
  handleYtInfo({ playerState: state, currentTime: currentTime,
                 duration: duration, muted: muted });
  return window.__reelDigState();
};
var detailTrack = null, detailReturnFocus = null;
var playStartedAt = 0, endedHandledFor = -1;

function dlStatus(t){
  if (t.dl) return 'downloaded';
  var cands = downloadCandidates(t);
  if (/free/.test(t.acq || '') ||
      cands.some(function(c){ return c.kind === 'free'; })) return 'free';
  if (t.acq === 'purchasable' ||
      cands.some(function(c){ return c.kind === 'buy'; })) return 'purchasable';
  return 'none';
}
function crateLabel(t){ return t.sg || t.g || ''; }
/* Ownership is its own dimension, orthogonal to crate and evaluation. */
function ownership(t){
  var st = dlStatus(t);
  if (st === 'downloaded') return { k: 'owned', label: 'Owned ✓' };
  if (st === 'free') return { k: 'free', label: 'Free ↓' };
  if (st === 'purchasable') return { k: 'purchasable', label: 'Purchasable' };
  return { k: 'missing', label: 'Missing' };
}
/* Unified source model. Data carries feed v1 sources[]
   ({platform,id,url,playable,buy,download,duration}) plus yt/sp ids. One
   transport bar drives whichever embed the best source needs:
   native audio (full custom controls, no embed surface), YouTube and
   SoundCloud and Spotify embeds minimized to a bar inset/strip,
   Audius via its stream API into native audio (embed fallback), and
   Bandcamp's small EmbeddedPlayer when a track id is known (its page
   URL alone can't embed, and it exposes no JS control API).
   Beatport/Traxsource have no embed API: preview audio, when present,
   plays natively and is marked preview; otherwise Buy link only. */
/* Playback priority: a full-length source always beats a preview, and
   Spotify is preview-tier (30s unless logged in), so it sits below every
   full-length player and only above store preview clips. The sort in
   sourcesOf() applies playable tier first, then this rank:
   native > YouTube > SoundCloud > Audius > Bandcamp > Spotify preview
   > Beatport/Traxsource preview. */
var SRC_RANK = { audio: 0, youtube: 1, soundcloud: 2, audius: 3,
                 bandcamp: 4, spotify: 5, beatport: 6, traxsource: 7 };
function embeddable(x){
  if (!x || (x.playable !== 'full' && x.playable !== 'preview')) return false;
  switch (x.platform){
    case 'youtube': case 'spotify': return !!x.id;
    case 'soundcloud': return !!(x.url || x.id);
    case 'audius': return !!(x.url || x.id || x.stream);
    case 'bandcamp': return !!(x.id || x.embed);
    case 'audio': case 'beatport': case 'traxsource': return !!x.stream;
    default: return !!x.stream;
  }
}
function sourcesOf(t){
  if (t._srcs) return t._srcs;
  var out = [];
  function push(x){ if (x && x.platform) out.push(x); }
  if (Array.isArray(t.sources)){
    t.sources.forEach(function(x){
      push({ platform: x.platform, id: x.id || null, url: x.url || null,
        playable: x.platform === 'spotify' ? 'preview' : (x.playable || null),
        buy: !!x.buy, download: !!x.download, free: !!x.free,
        quality: x.quality || x.format || null,
        stream: x.stream_url || x.audio_url || x.preview_url || null,
        embed: x.embed_url || null, duration: x.duration || null });
    });
  } else {
    if (t.audio) push({ platform: 'audio', stream: t.audio, playable: 'full' });
    if (t.yt) push({ platform: 'youtube', id: t.yt, playable: 'full',
      url: 'https://www.youtube.com/watch?v=' + t.yt });
    if (t.sp) push({ platform: 'spotify', id: t.sp, playable: 'preview',
      url: 'https://open.spotify.com/track/' + t.sp });
    (t.links || []).forEach(function(l){
      if (l.platform === 'soundcloud' || l.platform === 'audius' ||
          l.platform === 'bandcamp')
        push({ platform: l.platform, url: l.url, id: l.id || null,
               playable: 'full', duration: l.duration || null });
      if ((l.platform === 'beatport' || l.platform === 'traxsource') &&
          l.preview_url)
        push({ platform: l.platform, url: l.url, stream: l.preview_url,
               playable: 'preview' });
    });
    if ((t.p === 'audius' || t.p === 'bandcamp' || t.p === 'soundcloud') &&
        t.tu && !out.some(function(x){ return x.platform === t.p; }))
      push({ platform: t.p, url: t.tu, playable: 'full' });
    if (t.preview_url) push({ platform: 'beatport', stream: t.preview_url,
      playable: 'preview' });
  }
  out.sort(function(a, b){
    var pa = a.playable === 'full' ? 0 : a.playable === 'preview' ? 1 : 2;
    var pb = b.playable === 'full' ? 0 : b.playable === 'preview' ? 1 : 2;
    if (pa !== pb) return pa - pb;
    return (SRC_RANK[a.platform] == null ? 9 : SRC_RANK[a.platform]) -
           (SRC_RANK[b.platform] == null ? 9 : SRC_RANK[b.platform]);
  });
  t._srcs = out;
  return out;
}
function playableSources(t){ return sourcesOf(t).filter(embeddable); }
function bestSource(t){ return playableSources(t)[0] || null; }
function playable(t){ return !!bestSource(t); }
/* Preview-only = the best in-page source is a preview: Spotify's 30s
   (full track needs a Spotify login) or a store preview clip. */
function previewOnly(t){
  var b = bestSource(t);
  return !!b && b.playable === 'preview';
}

/* Download/completion priority. One primary link per row:
   1) a free download — direct (SoundCloud/Audius download enabled,
      Bandcamp free/name-your-price) before a Hypeddit gate;
   2) else the highest-quality purchasable download, by store:
      Bandcamp (FLAC) > Beatport (WAV) > Traxsource (WAV) >
      Qobuz (FLAC) > other stores;
   3) else the track page, non-Spotify first.
   Candidates merge t.buy[], feed sources[] (buy/download/free flags)
   and t.links[], deduped by URL. Artist/label/chart pages aren't the
   track's purchase page, so they rank last within their store and, if
   they're all there is, become a track search (Beatport) or an
   honestly-labeled Browse. */
var STORE_RANK = { bandcamp: 0, beatport: 1, traxsource: 2, qobuz: 3,
                   discogs: 4, rushhour: 4 };
var STORE_QUALITY = { bandcamp: 'FLAC', beatport: 'WAV',
                      traxsource: 'WAV', qobuz: 'FLAC' };
function platformOf(url, label){
  var u = String(url || '').toLowerCase();
  if (u.indexOf('bandcamp.com') >= 0) return 'bandcamp';
  if (u.indexOf('beatport.com') >= 0) return 'beatport';
  if (u.indexOf('traxsource.com') >= 0) return 'traxsource';
  if (u.indexOf('qobuz.com') >= 0) return 'qobuz';
  if (u.indexOf('hypeddit.com') >= 0) return 'hypeddit';
  if (u.indexOf('soundcloud.com') >= 0) return 'soundcloud';
  if (u.indexOf('audius.co') >= 0) return 'audius';
  if (u.indexOf('discogs.com') >= 0) return 'discogs';
  if (u.indexOf('rushhour.nl') >= 0) return 'rushhour';
  if (u.indexOf('spotify.com') >= 0) return 'spotify';
  if (u.indexOf('youtube.com') >= 0 || u.indexOf('youtu.be') >= 0)
    return 'youtube';
  var m = String(label || '').match(/buy on (.+)$/i);
  return m ? m[1].trim().toLowerCase().replace(/\s+/g, '') : null;
}
function pagePenalty(url){
  var u = String(url || '');
  if (/\/(artist|label)\//i.test(u)) return 4;
  if (/chart/i.test(u)) return 3;
  if (/\/(album|release)\//i.test(u)) return 1;
  return 0;
}
function downloadCandidates(t){
  var byUrl = {}, out = [];
  function add(url, platform, opts){
    if (!url) return;
    opts = opts || {};
    var c = byUrl[url];
    if (!c){
      c = { url: url, platform: platform || platformOf(url, opts.label),
            label: opts.label || null, quality: opts.quality || null,
            freeFlag: false, buyFlag: false, downloadFlag: false,
            order: out.length, kind: null };
      byUrl[url] = c; out.push(c);
    }
    if (opts.free) c.freeFlag = true;
    if (opts.buy) c.buyFlag = true;
    if (opts.download) c.downloadFlag = true;
    if (!c.quality && opts.quality) c.quality = opts.quality;
    if (!c.label && opts.label) c.label = opts.label;
    if (!c.platform && platform) c.platform = platform;
  }
  (t.buy || []).forEach(function(b){
    var isFree = /^free/i.test(b.label || '');
    add(b.url, platformOf(b.url, b.label),
        { label: b.label, free: isFree, buy: !isFree,
          quality: b.quality || b.format || null });
  });
  sourcesOf(t).forEach(function(x){
    if (x.url && (x.buy || x.download || x.free))
      add(x.url, x.platform,
          { free: x.free, buy: x.buy, download: x.download,
            quality: x.quality });
  });
  (t.links || []).forEach(function(l){
    if (STORE_RANK[l.platform] != null || l.platform === 'hypeddit')
      add(l.url, l.platform, { buy: l.platform !== 'hypeddit' });
  });
  var priceFree = /name your price/i.test(t.price || '') ||
                  /^\s*[$€£]?\s*0(\.00)?\b/.test(t.price || '');
  out.forEach(function(c){
    var p = c.platform;
    if (c.freeFlag || p === 'hypeddit' ||
        ((p === 'soundcloud' || p === 'audius') && c.downloadFlag) ||
        (p === 'bandcamp' && priceFree))
      c.kind = 'free';
    else if (c.buyFlag || STORE_RANK[p] != null)
      c.kind = 'buy';
    c.quality = c.quality
      ? String(c.quality).toUpperCase().split(/[^A-Z0-9-]+/)[0]
      : (STORE_QUALITY[p] || null);
    c.penalty = pagePenalty(c.url);
    c.score = c.kind === 'free'
      ? (p === 'hypeddit' ? 10 : 0) + c.penalty + c.order * 0.01
      : (STORE_RANK[p] == null ? 5 : STORE_RANK[p]) * 10 + c.penalty +
        c.order * 0.01;
  });
  return out.filter(function(c){ return c.kind; })
            .sort(function(a, b){ return a.score - b.score; });
}
function completion(t){
  var cands = downloadCandidates(t);
  var free = cands.filter(function(c){ return c.kind === 'free'; })[0];
  if (free)
    return { url: free.url, kind: 'free', platform: free.platform,
             short: 'Free ↓',
             long: 'Free download' + (free.platform
               ? ' — ' + platformLabel(free.platform) : '') };
  var paid = cands.filter(function(c){ return c.kind === 'buy'; })[0];
  if (paid){
    var store = platformLabel(paid.platform);
    var buyTxt = 'Buy' + (paid.quality ? ' · ' + paid.quality : '');
    if (paid.penalty >= 4 && paid.platform === 'beatport')
      return { url: 'https://www.beatport.com/search?q=' +
                 encodeURIComponent(t.a + ' ' + t.t),
               kind: 'buy', platform: paid.platform, short: 'Buy',
               long: buyTxt + ' — search Beatport' };
    if (paid.penalty >= 3)
      return { url: paid.url, kind: 'browse', platform: paid.platform,
               short: 'Browse', long: 'Browse — ' + store };
    return { url: paid.url, kind: 'buy', platform: paid.platform,
             short: buyTxt, long: buyTxt + ' — ' + store };
  }
  if (t.acq === 'purchasable')
    return { url: 'https://www.beatport.com/search?q=' +
               encodeURIComponent(t.a + ' ' + t.t),
             kind: 'buy', platform: 'beatport', short: 'Buy',
             long: 'Buy · WAV — search Beatport' };
  /* No download on offer: open the track page, full-length and
     non-Spotify first (sourcesOf is already in playback priority). */
  var page = sourcesOf(t).filter(function(x){
    return x.url && (x.playable === 'full' || x.playable === 'preview');
  })[0];
  if (page)
    return { url: page.url, kind: 'open', platform: page.platform,
             short: 'Open', long: 'Open on ' + platformLabel(page.platform) };
  if (t.tu && t.p !== 'spotify')
    return { url: t.tu, kind: 'open', platform: t.p, short: 'Open',
             long: 'Open on ' + platformLabel(t.p) };
  if (t.sp)
    return { url: 'https://open.spotify.com/track/' + t.sp,
             kind: 'open', platform: 'spotify', short: 'Open',
             long: 'Open on Spotify' };
  return { url: 'https://www.youtube.com/results?search_query=' +
             encodeURIComponent(t.a + ' ' + t.t),
           kind: 'search', platform: 'youtube', short: 'Search',
           long: 'Search YouTube' };
}
function fmtDate(s){
  if (!s) return '';
  var m = String(s).match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/);
  if (!m) return String(s);
  if (!m[2]) return m[1];
  var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  if (!m[3]) return months[+m[2] - 1] + ' ' + m[1];
  return months[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1];
}
function dateKey(s){
  if (!s) return '';
  var m = String(s).match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/);
  return m ? m[1] + '-' + (m[2] || '00') + '-' + (m[3] || '00') : '';
}
function fmtTime(s){
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
}

/* ================= genre picker + my order =================
   The picker at the top is the one crate/genre control. Set order is a
   per-genre/crate sequence set by dragging rows; it persists in
   localStorage keyed by the view + track identity (artist|title),
   so it survives reloads and new tracks simply append. */
var CRATE_ORDER = ['House & Disco', 'UKG & Breaks', 'Bass & Dubstep',
  'Drum & Bass', 'Tech House', 'Afro & Melodic House',
  'Techno & Detroit', 'Leftfield Club'];
function genreMatch(t, sel){
  sel = sel == null ? genreSel : sel;
  if (!sel) return true;
  if (sel.indexOf('c:') === 0) return t.sg === sel.slice(2);
  if (sel.indexOf('g:') === 0) return t.g === sel.slice(2);
  return true;
}
function viewKey(){ return genreSel || 'all'; }
function viewLabel(){
  return genreSel ? genreSel.slice(2) : 'All tracks';
}
function trackId(t){ return t.id || (t.a + '|' + t.t); }
var ORDER_KEY = 'reel-dig-my-order-v1';
var myOrders = (function(){
  try {
    var raw = window.CrateStore.getItem(ORDER_KEY);
    var parsed = raw ? JSON.parse(raw) : null;
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch(e){ return {}; }
})();
function persistOrders(){
  try { window.CrateStore.setItem(ORDER_KEY, JSON.stringify(myOrders)); }
  catch(e){}
}
/* ================= evaluation + hot cues =================
   Everything arrives auto-crated (provisional crate) AND in the Inbox.
   Keep/Maybe/Heard/Skip clears the Inbox: Keep confirms the crate,
   Maybe/Heard stay in the pool tagged, Skip archives out of the
   crates. Review sends any track back to the Inbox. State and cues
   persist on this device, keyed by artist|title like Set order. */
var EVAL_KEY = 'reel-dig-eval-v1', CUE_KEY = 'reel-dig-cues-v1';
function loadStore(key){
  try {
    var raw = window.CrateStore.getItem(key);
    var parsed = raw ? JSON.parse(raw) : null;
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch(e){ return {}; }
}
var evalStore = loadStore(EVAL_KEY), cueStore = loadStore(CUE_KEY);
function persistStore(key, obj){
  try { window.CrateStore.setItem(key, JSON.stringify(obj)); } catch(e){}
}
function evalOf(t){
  var e = evalStore[trackId(t)];
  return e && e.s ? e.s : null;
}
function inInbox(t){ var s = evalOf(t); return !s || s === 'review'; }
function isAccepted(t){
  var s = evalOf(t);
  return s === 'keep' || s === 'maybe' || s === 'heard';
}
function evalPass(t){
  var ef = $('evalFilter') ? $('evalFilter').value : '', s = evalOf(t);
  if (view === 'inbox'){
    if (!inInbox(t)) return false;
    if (ef === 'review') return s === 'review';
    if (ef === 'unreviewed') return !s;
    if (ef) return false;
    return true;
  }
  if (!ef) return isAccepted(t);
  if (ef === 'all') return true;
  if (ef === 'accepted') return isAccepted(t);
  if (ef === 'unreviewed') return !s;
  return s === ef;
}
var EVAL_LABEL = { keep: 'Keep', maybe: 'Maybe', heard: 'Heard',
                   skip: 'Skip', review: 'Review' };
var lastEval = null;
function setEval(t, state){
  if (!t) return;
  var id = trackId(t), prev = evalOf(t);
  if (prev === state && state !== 'review') return;
  lastEval = { id: id, prev: prev };
  evalStore[id] = { s: state, at: new Date().toISOString() };
  persistStore(EVAL_KEY, evalStore);
  apply();
  var msg = EVAL_LABEL[state] + '.';
  showNote(msg + ' <button id="undoEval">Undo</button>');
  var u = $('undoEval');
  if (u) u.onclick = function(){
    if (!lastEval) return;
    if (lastEval.prev)
      evalStore[lastEval.id] = { s: lastEval.prev, at: new Date().toISOString() };
    else delete evalStore[lastEval.id];
    persistStore(EVAL_KEY, evalStore);
    lastEval = null;
    showNote('');
    apply();
    if (detailTrack) renderDetail();
  };
}
function cuesOf(t){
  var c = cueStore[trackId(t)];
  return Array.isArray(c) ? c.slice().sort(function(a,b){ return a.sec - b.sec; }) : [];
}
function addCue(t, label, sec){
  var id = trackId(t);
  if (!Array.isArray(cueStore[id])) cueStore[id] = [];
  cueStore[id].push({ sec: Math.round(sec * 10) / 10, label: label,
                      at: new Date().toISOString(),
                      sp: curSource ? curSource.platform : null,
                      sid: curSource ? (curSource.id || null) : null });
  persistStore(CUE_KEY, cueStore);
  signalsOf(t).cueMarks++;
  persistSignals();
}
function deleteCue(t, sec, label){
  var id = trackId(t);
  if (!Array.isArray(cueStore[id])) return;
  cueStore[id] = cueStore[id].filter(function(c){
    return !(Math.abs(c.sec - sec) < 0.05 && c.label === label);
  });
  if (!cueStore[id].length) delete cueStore[id];
  persistStore(CUE_KEY, cueStore);
}
/* Soft signals, captured invisibly: early skips and seek-skips are
   weak negative evidence, completion/replay/cue-marks positive.
   Nothing auto-removes; after repeated early/seek skips a quiet
   "remove?" suggestion appears on the row for the user to confirm. */
var SIGNAL_KEY = 'reel-dig-signals-v1';
var signalStore = loadStore(SIGNAL_KEY);
function signalsOf(t){
  var id = trackId(t);
  if (!signalStore[id] || typeof signalStore[id] !== 'object')
    signalStore[id] = { plays: 0, completions: 0, replays: 0,
      cueMarks: 0, earlySkips: [], seekSkips: [], dismissedAt: 0 };
  return signalStore[id];
}
function persistSignals(){ persistStore(SIGNAL_KEY, signalStore); }
function skipSignalCount(t){
  var sg = signalStore[trackId(t)];
  if (!sg) return 0;
  return (sg.earlySkips || []).length + (sg.seekSkips || []).length;
}
var session = null;
function finalizeSession(ctx){
  if (!session) return;
  var t = session.track, sg = signalsOf(t);
  var dur = session.dur || durSec || 0;
  var at = Math.max(posSec || 0, 0);
  var pct = dur > 0 ? at / dur : 0;
  var maxPct = dur > 0 ? session.maxPos / dur : 0;
  var explicit = ctx === 'remove' || ctx === 'eval' || ctx === 'error';
  if (!explicit && !session.completed){
    if (maxPct >= .9){
      sg.completions++;
    } else if ((at < 30 && (dur <= 0 || pct < .15)) ||
               (dur > 0 && pct < .08 && at < 45)){
      sg.earlySkips.push({ sec: Math.round(at * 10) / 10,
        pct: Math.round(pct * 1000) / 1000, ctx: ctx || 'switch',
        view: view, at: new Date().toISOString() });
      sg.earlySkips = sg.earlySkips.slice(-20);
    }
    var settled = session.lastSeekAt &&
      (Date.now() - session.lastSeekAt > 30000);
    if (session.forwardSeeks >= 3 && !settled){
      sg.seekSkips.push({ seeks: session.forwardSeeks,
        furthestPct: Math.round(maxPct * 1000) / 1000,
        ctx: ctx || 'switch', view: view,
        at: new Date().toISOString() });
      sg.seekSkips = sg.seekSkips.slice(-20);
    }
  }
  persistSignals();
  session = null;
}
function beginSession(t, ctx){
  var sg = signalsOf(t);
  if (sg.plays > 0) sg.replays++;
  sg.plays++;
  persistSignals();
  session = { track: t, ctx: ctx || 'play', startedAt: Date.now(),
              maxPos: 0, dur: 0, forwardSeeks: 0, lastSeekAt: 0,
              completed: false };
}
function sortedBySaved(list, key){
  var saved = myOrders[key] || [], pos = {};
  saved.forEach(function(id, i){ if (pos[id] == null) pos[id] = i; });
  return list.slice().sort(function(x, y){
    var px = pos[trackId(x)], py = pos[trackId(y)];
    if (px == null && py == null)
      return dateKey(y.added).localeCompare(dateKey(x.added)) || x._idx - y._idx;
    if (px == null) return 1;
    if (py == null) return -1;
    return px - py;
  });
}
/* Save the displayed sequence as this view's order. Tracks hidden by
   search/other filters keep their slots in the saved sequence; the
   visible ones are replaced in their new relative order. */
function saveMyOrder(newVisible){
  var key = viewKey();
  var base = sortedBySaved(T.filter(function(t){ return genreMatch(t); }), key);
  var visible = {};
  newVisible.forEach(function(t){ visible[trackId(t)] = 1; });
  var seq = newVisible.slice();
  var merged = base.map(function(t){
    return visible[trackId(t)] ? seq.shift() : t;
  });
  myOrders[key] = merged.map(trackId);
  persistOrders();
}
/* A drag (or Alt+arrow) commits: the sequence becomes your Set order
   for this crate, and the queue follows the list. */
function commitOrder(newVisible, focusIdx){
  saveMyOrder(newVisible);
  orderMode = 'set'; lens = null;
  apply();
  if (focusIdx != null){
    var row = document.querySelector('.row[data-i="' + focusIdx + '"] .drag');
    if (row) row.focus({ preventScroll: true });
  }
  showNote('Set order saved.');
}
function updateResetOrder(){
  var btn = $('resetOrder');
  if (!btn) return;
  var has = !!(myOrders[viewKey()] && myOrders[viewKey()].length);
  btn.disabled = !has;
}
function renderGenrePicker(){
  var crates = {}, genres = {};
  T.forEach(function(t){
    if (t.sg) crates[t.sg] = 1;
    if (t.g && t.g !== 'Electronic & DJ') genres[t.g] = 1;
  });
  var crateNames = CRATE_ORDER.filter(function(n){ return crates[n]; })
    .concat(Object.keys(crates).filter(function(n){
      return CRATE_ORDER.indexOf(n) < 0; }).sort());
  var items = [{ v: '', label: 'All' },
               { v: 'g:Electronic & DJ', label: 'Electronic & DJ' }];
  crateNames.forEach(function(n){ items.push({ v: 'c:' + n, label: n }); });
  Object.keys(genres).sort().forEach(function(n){
    items.push({ v: 'g:' + n, label: n });
  });
  $('genrePicker').innerHTML = items.map(function(it){
    var n = T.filter(function(t){
      return (quarOn || !t.q) && genreMatch(t, it.v) && evalPass(t);
    }).length;
    return '<button data-genre="' + esc(it.v) + '" aria-pressed="' +
      String(genreSel === it.v) + '">' + esc(it.label) +
      '<span class="gc">' + n + '</span></button>';
  }).join('');
  Array.prototype.forEach.call(
    document.querySelectorAll('#genrePicker button'), function(b){
      b.onclick = function(){
        genreSel = b.dataset.genre;
        renderGenrePicker();
        apply();
      };
    });
}
function camOrder(cam){
  if (!cam) return 999;
  return parseInt(cam, 10) * 2 + (cam.slice(-1) === 'B' ? 1 : 0);
}
(function(){
  var counts = {};
  T.forEach(function(t){ if (t.cam) counts[t.cam] = (counts[t.cam] || 0) + 1; });
  Object.keys(counts).sort(function(a,b){ return camOrder(a) - camOrder(b); }).forEach(function(cam){
    var o = document.createElement('option');
    o.value = cam; o.textContent = 'Key ' + cam + ' (' + counts[cam] + ')';
    $('keyFilter').appendChild(o);
  });
  var none = document.createElement('option');
  none.value = 'none'; none.textContent = 'No key';
  $('keyFilter').appendChild(none);
})();

/* ================= mix sequencing =================
   Greedy harmonic sequencing: from the seed track, repeatedly pick the
   best next by Camelot compatibility (same key, ±1 same letter, relative
   major/minor), BPM proximity (half/double-time counted as equivalent,
   ±3% preferred), same/adjacent crate, and never the same artist twice
   in a row when an alternative exists. YouTube-playable tracks are
   preferred so the queue can run uninterrupted. */
function parseCam(cam){
  if (!cam) return null;
  var m = String(cam).match(/^(\d{1,2})([AB])$/);
  return m ? { n: +m[1], l: m[2] } : null;
}
function keyScore(a, b){
  var x = parseCam(a), y = parseCam(b);
  if (!x || !y) return 2.0;                       /* unknown: mild penalty */
  var d = Math.abs(x.n - y.n); d = Math.min(d, 12 - d);
  if (d === 0 && x.l === y.l) return 0;           /* same key */
  if (d === 0) return 0.8;                        /* relative major/minor */
  if (d === 1 && x.l === y.l) return 0.8;         /* ±1, same letter */
  if (d === 2 && x.l === y.l) return 2.2;         /* energy boost */
  if (d === 1) return 2.6;                        /* diagonal */
  return 3.5 + d * 0.4;
}
function bpmScore(a, b){
  if (!a || !b) return 1.6;
  var r = b / a;
  while (r > 1.4142) r /= 2;                      /* half/double-time equivalence */
  while (r < 0.7071) r *= 2;
  var pct = Math.abs(r - 1);
  return Math.min(pct * 55, 6);                   /* 3% ≈ 1.65, 6% ≈ 3.3 */
}
function artistKey(t){
  return String(t.a || '').toLowerCase().split(/ feat\.?| ft\.?| x | & |, /)[0].trim();
}
function mixScore(from, to){
  var s = keyScore(from.cam, to.cam) + bpmScore(from.bpm, to.bpm);
  if (from.sg && to.sg && from.sg === to.sg) s += 0;
  else if (from.g && to.g && from.g === to.g) s += 0.9;
  else s += 1.8;
  if (artistKey(from) && artistKey(from) === artistKey(to)) s += 9;
  if (previewOnly(to)) s += .8;                   /* auditioning runs cleaner full-length */
  return s;
}
/* Auto order: frame the pool rather than just chain compatible tracks.
   An energy arc (open low, build, peak late, close down) is the target
   at each position; the greedy pick balances arc fit against harmonic
   transition cost (Camelot, BPM proximity, crate change, same artist).
   Every track is placed — this is crating, not playback — with a small
   preference for full-length sources so auditioning runs clean. */
var CRATE_ENERGY = { 'Afro & Melodic House': .38, 'House & Disco': .45,
  'Tech House': .55, 'Leftfield Club': .6, 'UKG & Breaks': .66,
  'Techno & Detroit': .7, 'Bass & Dubstep': .8, 'Drum & Bass': .9 };
function energyOf(t){
  var base = CRATE_ENERGY[t.sg] != null ? CRATE_ENERGY[t.sg] : .5;
  if (!t.bpm) return base;
  var b = t.bpm;
  while (b < 85) b *= 2;
  while (b > 182) b /= 2;
  var fromBpm = Math.max(0, Math.min(1, (b - 95) / 80));
  return fromBpm * .7 + base * .3;
}
function arcTarget(frac){
  var pts = [[0,.34],[.25,.54],[.55,.78],[.75,.94],[.88,1],[1,.52]];
  for (var i = 1; i < pts.length; i++){
    if (frac <= pts[i][0]){
      var a = pts[i-1], b = pts[i];
      return a[1] + (b[1] - a[1]) * (frac - a[0]) / (b[0] - a[0]);
    }
  }
  return .52;
}
function autoOrder(list){
  if (list.length < 3) return list.slice();
  var pool = list.slice(), order = [], cur = null;
  while (pool.length){
    var frac = order.length / Math.max(1, list.length - 1);
    var target = arcTarget(frac), bestI = 0, bestS = Infinity;
    for (var i = 0; i < pool.length; i++){
      var t = pool[i];
      var sc = Math.abs(energyOf(t) - target) * 6;
      if (cur) sc += mixScore(cur, t);
      if (!t.bpm) sc += .5;
      if (!t.cam) sc += .5;
      if (sc < bestS - 1e-9){ bestS = sc; bestI = i; }
    }
    cur = pool.splice(bestI, 1)[0];
    order.push(cur);
  }
  return order;
}
function phaseOf(i, n){
  var f = n <= 1 ? 0 : i / (n - 1);
  if (f < .15) return 'Open';
  if (f < .6) return 'Build';
  if (f < .86) return 'Peak';
  return 'Close';
}
/* Transition read between neighbours, for the dot in Set/Auto. */
function transitionOf(from, to){
  if (!from || !to) return null;
  var ks = keyScore(from.cam, to.cam), bs = bpmScore(from.bpm, to.bpm);
  if (ks <= .8 && bs <= 1.7)
    return { k: 'smooth', label: 'Smooth' };
  if (ks <= 2.6 && bs <= 3.4)
    return { k: 'ok', label: 'OK' };
  return { k: 'jump', label: 'Jump' };
}
function buildQueue(){
  /* Queue follows the displayed order. If the playing track just left
     the view (kept out of the Inbox, say), keep its place in the old
     queue so auto-next continues with the track after it instead of
     restarting from the top of the list. */
  var old = queue;
  if (curTrack && filtered.indexOf(curTrack) < 0 &&
      old.indexOf(curTrack) >= 0){
    queue = old.filter(function(t){
      return t === curTrack || filtered.indexOf(t) >= 0;
    });
    filtered.forEach(function(t){
      if (queue.indexOf(t) < 0) queue.push(t);
    });
  } else {
    queue = filtered.slice();
  }
}

/* Discovery provenance: where the track was actually found. Instagram
   tracks link the author's profile and the exact saved reel (each one,
   if several); YouTube finds link the discovery video/channel, with the
   discovered_via note in the row. External links open in a new tab. */
function provHtml(t, full){
  var parts = [];
  (t.reels || []).forEach(function(r){
    var handle = String(r.author || '').replace(/^@/, ''), s = '';
    if (handle) s += '<a target="_blank" rel="noopener" href="https://www.instagram.com/' +
      esc(encodeURIComponent(handle)) + '/">@' + esc(handle) + '</a>';
    if (r.url) s += (s ? ' · ' : '') + '<a target="_blank" rel="noopener" href="' +
      esc(r.url) + '">reel ↗</a>';
    if (s) parts.push(s);
  });
  if (!parts.length && t.syt)
    parts.push('<a target="_blank" rel="noopener" href="' + esc(t.syt.url) +
      '">' + esc(t.syt.channel || 'YouTube') + ' ↗</a>');
  (t.spl || []).forEach(function(x){
    if (!x || !x.name) return;
    var s = x.url
      ? '<a target="_blank" rel="noopener" href="' + esc(x.url) + '">' +
        esc(x.name) + ' ↗</a>'
      : esc(x.name);
    if (x.position) s += ' · #' + esc(x.position);
    parts.push(s);
  });
  return parts.join(' · ');
}

/* ================= list ================= */
/* Camelot wheel colour: hue walks the wheel, A minor / B major. */
function camColor(cam){
  var c = parseCam(cam);
  if (!c) return 'transparent';
  var hue = (c.n - 1) * 30;
  return 'hsl(' + hue + ' 70% ' + (c.l === 'A' ? '58%' : '72%') + ')';
}
function bpmBand(t){
  if (!t.bpm) return 'No BPM';
  var b = t.bpm;
  if (b < 110) return 'Under 110';
  if (b < 120) return '110–119';
  if (b < 125) return '120–124';
  if (b < 130) return '125–129';
  if (b < 135) return '130–134';
  if (b < 140) return '135–139';
  if (b < 150) return '140–149';
  if (b < 165) return '150–164';
  return '165+';
}
function groupOf(t, i, n){
  if (view === 'inbox') return null;
  if (lens === 'genre') return crateLabel(t) || 'Uncrated';
  if (lens === 'key') return t.cam ? 'Key ' + t.cam : 'No key';
  if (lens === 'bpm') return bpmBand(t);
  if (lens) return null;
  if (orderMode === 'auto' && view === 'crates') return phaseOf(i, n);
  if (orderMode === 'set' && view === 'crates'){
    var saved = myOrders[viewKey()] || [];
    if (saved.length && saved.indexOf(trackId(t)) < 0)
      return 'Not in set';
    return null;
  }
  return 'Added ' + fmtDate(t.added);
}
function groupMeta(list){ return String(list.length); }
function rowHtml(t, i, prev){
  var showPos = view === 'crates' && !lens &&
                (orderMode === 'set' || orderMode === 'auto');
  var tr = showPos && prev ? transitionOf(prev, t) : null;
  var playing = t === curTrack;
  var bpmHtml = '<span class="bpmcol">' +
    (t.bpm ? '<span class="bn">' + esc(t.bpm) + '</span>'
           : '<span class="bn none">—</span>') + '</span>';
  var keyHtml = '<span class="keycol' + (t.cam ? '' : ' none') + '">' +
    (t.cam ? esc(t.cam) : '—') + '</span>';
  return '<div class="row' + (playing ? ' playing' : '') +
    '" data-i="' + i + '" data-tidx="' + t._idx +
    '" role="listitem"><div class="rowtop">' +
    '<button class="rowmain" data-i="' + i + '" data-tidx="' + t._idx +
    '" aria-label="' +
      (playing && isPlaying ? 'Pause ' : 'Play ') + esc(t.t) + ' by ' +
      esc(t.a) + '">' +
    '<span class="playicon" aria-hidden="true">' +
      (playing && isPlaying ? '❙❙' : '▶') + '</span>' +
    '<span class="t"><span class="ti">' +
      (showPos ? '<span class="pos">' +
        (tr ? '<span class="tdot ' + tr.k + '"></span>' : '') +
          (i + 1) + ' · </span>' : '') +
      esc(t.t) + '</span>' +
    '<span class="a"><span class="artist">' + esc(t.a) + '</span>' +
      (view === 'inbox' && (t.sg || t.g)
        ? ' <span class="crate">· ' + esc(t.sg || t.g) + '</span>' : '') +
      '</span></span>' +
    bpmHtml + keyHtml + '</button>' +
    (view === 'crates'
      ? '<button class="drag" data-i="' + i + '" aria-label="Reorder ' +
        esc(t.t) + ' by ' + esc(t.a) + '">≡</button>'
      : '') +
    '<button class="rowmenu" data-i="' + i + '" data-tidx="' + t._idx +
    '" aria-haspopup="menu" aria-expanded="false" aria-label="Options for ' +
    esc(t.t) + ' by ' + esc(t.a) + '">⋯</button>' +
    '</div></div>';
}
/* Tabs, description, order/lens pressed states, crate counts. */
function updateChrome(){
  document.body.classList.toggle('view-inbox', view === 'inbox');
  document.body.classList.toggle('view-crates', view === 'crates');
  var inboxN = T.filter(function(t){
    return (quarOn || !t.q) && inInbox(t); }).length;
  var acceptedN = T.filter(function(t){
    return (quarOn || !t.q) && isAccepted(t); }).length;
  $('tabInbox').setAttribute('aria-pressed', String(view === 'inbox'));
  $('tabCrates').setAttribute('aria-pressed', String(view === 'crates'));
  $('inboxCount').textContent = inboxN;
  $('cratesCount').textContent = acceptedN;
  $('orderSeg').style.display = view === 'crates' ? '' : 'none';
  Array.prototype.forEach.call(
    document.querySelectorAll('#orderSeg button[data-order]'), function(b){
      b.setAttribute('aria-pressed', String(orderMode === b.dataset.order));
    });
  Array.prototype.forEach.call(
    document.querySelectorAll('.lens button[data-lens]'), function(b){
      var on = lens === b.dataset.lens;
      b.setAttribute('aria-pressed', String(on));
      b.textContent = b.dataset.lens === 'bpm'
        ? 'BPM' + (on ? (lensDir > 0 ? ' ↑' : ' ↓') : '')
        : b.dataset.lens === 'key'
          ? 'Key' + (on && lensDir < 0 ? ' ↓' : '')
          : 'Genre';
    });
  $('chBpm').setAttribute('aria-pressed', String(lens === 'bpm'));
  $('chBpm').textContent = 'BPM' +
    (lens === 'bpm' ? (lensDir > 0 ? ' ↑' : ' ↓') : '');
  $('chKey').setAttribute('aria-pressed', String(lens === 'key'));
  $('chKey').textContent = 'Key' + (lens === 'key' && lensDir < 0 ? ' ↓' : '');
  var sortSel = $('sort');
  sortSel.value = lens === 'bpm' ? (lensDir > 0 ? 'bpm-asc' : 'bpm-desc')
    : lens ? lens : '';
  if (view === 'inbox'){
    $('viewActions').innerHTML = '';
  } else {
    var ef = $('evalFilter').value;
    var acts = '';
    if (lens || orderMode === 'auto')
      acts += '<button id="vaSaveSet">Save as Set order</button>';
    if (orderMode === 'set' && myOrders[viewKey()] &&
        myOrders[viewKey()].length)
      acts += '<button id="vaResetSet">Reset Set order</button>';
    if (!acceptedN && !ef)
      acts += '<button id="vaShowAll">Show all</button>';
    $('viewActions').innerHTML = acts;
  }
  var va;
  if ((va = $('vaSaveSet'))) va.onclick = function(){
    commitOrder(filtered.slice(), null);
  };
  if ((va = $('vaResetSet'))) va.onclick = function(){
    $('resetOrder').click();
  };
  if ((va = $('vaShowAll'))) va.onclick = function(){
    $('evalFilter').value = 'all'; apply();
  };
  renderGenrePicker();
  if (!$('exportPanel').hidden) renderExportPanel();
}
function wrapEl(){ return document.querySelector('.wrap'); }
function setView(v){
  if (view === v) return;
  view = v;
  $('evalFilter').value = '';
  apply();
  wrapEl().scrollTop = 0;
}
function apply(){
  var q = $('q').value.trim().toLowerCase();
  var s = $('src').value, dl = $('dl').value;
  var kf = $('keyFilter').value, disc = $('disc').value;
  filtered = T.filter(function(t){
    if (!quarOn && t.q) return false;
    if (!evalPass(t)) return false;
    if (disc === 'instagram' && !(t.reels && t.reels.length)) return false;
    if (disc === 'youtube' && !t.syt) return false;
    if (disc === 'spotify_playlist' && !(t.spl && t.spl.length)) return false;
    if (kf === 'none' && t.cam) return false;
    if (kf && kf !== 'none' && t.cam !== kf) return false;
    if (q && (t.a + ' ' + t.t + ' ' + crateLabel(t) + ' ' + (t.pl || '') + ' ' +
        (t.cam || '') + ' ' + (t.bpm || '') + ' ' + (t.rel || '') + ' ' +
        (evalOf(t) || '') + ' ' + ownership(t).label + ' ' +
        (t.reels || []).map(function(r){ return r.author || ''; }).join(' ') + ' ' +
        (t.syt ? t.syt.channel + ' ' + (t.syt.dv || '') : '') + ' ' +
        (t.spl || []).map(function(x){ return x.name || ''; }).join(' ') + ' ' +
        (t.why || '')).toLowerCase().indexOf(q) < 0) return false;
    if (!genreMatch(t)) return false;
    if (s){
      if (s === 'not_found'){
        if (t.p !== 'not_found' && (t.sources || []).length) return false;
      } else if (!sourcesOf(t).some(function(x){ return x.platform === s; }) &&
                 t.p !== s) return false;
    }
    if (dl && dlStatus(t) !== dl) return false;
    return true;
  });
  var byNewest = function(x, y){
    return dateKey(y.added).localeCompare(dateKey(x.added)) || x._idx - y._idx;
  };
  if (lens === 'artist')
    filtered.sort(function(x,y){ return (x.a+x.t).localeCompare(y.a+y.t); });
  else if (lens === 'title')
    filtered.sort(function(x,y){ return (x.t+x.a).localeCompare(y.t+y.a); });
  else if (lens === 'release')
    filtered.sort(function(x,y){
      return dateKey(y.rel).localeCompare(dateKey(x.rel)) ||
             (x.a+x.t).localeCompare(y.a+y.t); });
  else if (lens === 'bpm')
    filtered.sort(function(x, y){
      if (!x.bpm && !y.bpm) return byNewest(x, y);
      if (!x.bpm) return 1;
      if (!y.bpm) return -1;
      return (x.bpm - y.bpm) * lensDir ||
             camOrder(x.cam) - camOrder(y.cam) || byNewest(x, y); });
  else if (lens === 'key')
    filtered.sort(function(x, y){
      if (!x.cam && !y.cam) return byNewest(x, y);
      if (!x.cam) return 1;
      if (!y.cam) return -1;
      return (camOrder(x.cam) - camOrder(y.cam)) * lensDir ||
             (x.bpm || 1e9) - (y.bpm || 1e9) || byNewest(x, y); });
  else if (lens === 'genre')
    filtered.sort(function(x, y){
      var gx = crateLabel(x), gy = crateLabel(y);
      var ix = CRATE_ORDER.indexOf(gx), iy = CRATE_ORDER.indexOf(gy);
      if (ix < 0) ix = 99; if (iy < 0) iy = 99;
      return ix - iy || gx.localeCompare(gy) ||
             (x.bpm || 1e9) - (y.bpm || 1e9) || byNewest(x, y); });
  else if (view === 'crates' && orderMode === 'set')
    filtered = sortedBySaved(filtered, viewKey());
  else if (view === 'crates' && orderMode === 'auto')
    filtered = autoOrder(filtered);
  else
    filtered.sort(byNewest);

  $('count').textContent = filtered.length;
  $('filterBtn').classList.toggle('active',
    !!(s || dl || kf || disc || quarOn || $('evalFilter').value));
  updateResetOrder();
  updateChrome();

  if (!filtered.length){
    var anyFilter = !!(q || genreSel || s || dl || kf || disc ||
                       $('evalFilter').value);
    $('list').innerHTML = '<div class="empty">' +
      (anyFilter
        ? '<button id="clearFilters">Clear filters</button>' : '') +
      (view === 'crates'
        ? '<button id="emptyInbox">Inbox</button>' : '') +
      '</div>';
    var cf = $('clearFilters');
    if (cf) cf.onclick = clearFilters;
    var ei = $('emptyInbox');
    if (ei) ei.onclick = function(){ setView('inbox'); };
    queue = curTrack ? [curTrack] : [];
      return;
  }
  var html = [], prevGroup = null, groupStart = 0;
  for (var i = 0; i < filtered.length; i++){
    var g = groupOf(filtered[i], i, filtered.length);
    if (g !== prevGroup){
      if (g){
        var j = i;
        while (j < filtered.length &&
               groupOf(filtered[j], j, filtered.length) === g) j++;
        html.push('<div class="grouphead"><span class="gh-t">' + esc(g) +
          '</span><span class="gh-m">' +
          esc(groupMeta(filtered.slice(i, j))) + '</span></div>');
      }
      prevGroup = g; groupStart = i;
    }
    html.push(rowHtml(filtered[i], i, i ? filtered[i-1] : null));
  }
  $('list').innerHTML = html.join('');
  /* Capture the track object itself at bind time: a row always plays
     the track it displays, whatever filtering/sorting does to the
     shared `filtered` array between render and tap. */
  Array.prototype.forEach.call(document.querySelectorAll('.rowmain'), function(r){
    var track = T[+r.dataset.tidx];
    r.onclick = function(){
      if (Date.now() < suppressClickUntil || !track) return;
      closeRowMenu();
      if (track === curTrack) togglePlay();
      else play(track, null, { scroll: false, ctx: 'row' });
    };
  });
  Array.prototype.forEach.call(document.querySelectorAll('.rowmenu'), function(r){
    var track = T[+r.dataset.tidx];
    r.onclick = function(e){
      e.stopPropagation();
      if (Date.now() < suppressClickUntil || !track) return;
      openRowMenu(track, r);
    };
  });
  attachRowDrag();
  buildQueue();
}
function platformLabel(p){
  return {bandcamp:'Bandcamp', hypeddit:'Hypeddit', audius:'Audius', leak:'leak site',
          not_found:'no link', youtube:'YouTube', spotify:'Spotify',
          soundcloud:'SoundCloud', beatport:'Beatport', traxsource:'Traxsource',
          discogs:'Discogs', rushhour:'Rush Hour', qobuz:'Qobuz', deezer:'Deezer',
          audio:'audio file'}[p] || p || 'no link';
}
function clearFilters(){
  $('q').value = ''; genreSel = '';
  $('src').value = ''; $('dl').value = '';
  $('disc').value = '';
  $('keyFilter').value = '';
  $('evalFilter').value = '';
  lens = null; lensDir = 1;
  quarOn = false; $('quar').setAttribute('aria-pressed', 'false');
  $('quar').textContent = 'Off';
  apply();
}
function markPlaying(scroll){
  var found = null;
  Array.prototype.forEach.call(document.querySelectorAll('.row'), function(r){
    var t = T[+r.dataset.tidx], on = !!t && t === curTrack;
    r.classList.toggle('playing', on);
    var pb = r.querySelector('.playicon');
    if (pb) pb.textContent = on && isPlaying ? '❙❙' : '▶';
    var main = r.querySelector('.rowmain');
    if (main && t)
      main.setAttribute('aria-label',
        (on && isPlaying ? 'Pause ' : 'Play ') + t.t + ' by ' + t.a);
    if (on) found = r;
  });
  if (scroll && found) found.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/* ================= reorder: drag / long-press =================
   Grab the ≡ handle, or press-and-hold a row, and drag: the row
   lifts, neighbours shift out of the way, drop commits the new
   sequence as Set order for the current crate. Alt+↑/↓ does
   the same from the keyboard. */
var dragState = null, pendingPress = null;
function attachRowDrag(){
  if (view !== 'crates') return;
  Array.prototype.forEach.call(document.querySelectorAll('.row'), function(row){
    var handle = row.querySelector('.drag');
    var main = row.querySelector('.rowmain');
    if (handle){
      handle.addEventListener('pointerdown', function(e){
        if (e.button > 0 || dragState) return;
        e.preventDefault();
        beginDrag(row, e.pointerId, e.clientY, handle, true);
      });
      handle.addEventListener('contextmenu', function(e){ e.preventDefault(); });
    }
    if (main){
      main.addEventListener('pointerdown', function(e){
        if (e.button > 0 || dragState || pendingPress) return;
        var press = { row: row, id: e.pointerId, x: e.clientX, y: e.clientY,
                      timer: null };
        press.timer = setTimeout(function(){
          if (pendingPress !== press) return;
          pendingPress = null;
          beginDrag(row, press.id, press.y, main, false);
          try { if (navigator.vibrate) navigator.vibrate(10); } catch(err){}
        }, 380);
        pendingPress = press;
      });
      main.addEventListener('contextmenu', function(e){
        if (dragState || pendingPress) e.preventDefault();
      });
    }
  });
}
function beginDrag(row, pointerId, clientY, captureEl, viaHandle){
  if (dragState || view === 'inbox') return;  /* Set order lives in Crates */
  document.body.classList.add('dragging');
  var rows = Array.prototype.slice.call(document.querySelectorAll('.row'));
  void $('list').offsetHeight;   /* settle collapsed provenance first */
  dragState = {
    row: row, rows: rows, id: pointerId, viaHandle: viaHandle,
    from: +row.dataset.i, to: +row.dataset.i,
    startY: clientY, lastY: clientY, startScroll: wrapEl().scrollTop,
    tops: rows.map(function(r){ return r.offsetTop; }),
    heights: rows.map(function(r){ return r.offsetHeight; }),
    timer: null
  };
  row.classList.add('lifted');
  try { captureEl.setPointerCapture(pointerId); } catch(e){}
  suppressClickUntil = Date.now() + 600;
  dragState.timer = setInterval(function(){
    if (!dragState) return;
    var y = dragState.lastY, h = window.innerHeight;
    if (y < 110) wrapEl().scrollTop -= 14;
    else if (y > h - 150) wrapEl().scrollTop += 14;
    else return;
    updateDrag();
  }, 50);
  updateDrag();
}
function updateDrag(){
  var d = dragState;
  if (!d) return;
  var dy = d.lastY - d.startY + (wrapEl().scrollTop - d.startScroll);
  d.row.style.transform = 'translateY(' + dy + 'px)';
  var center = d.tops[d.from] + dy + d.heights[d.from] / 2;
  var to = 0;
  d.rows.forEach(function(r, i){
    if (i !== d.from && d.tops[i] + d.heights[i] / 2 < center) to++;
  });
  d.to = Math.max(0, Math.min(d.rows.length - 1, to));
  d.rows.forEach(function(r, i){
    if (i === d.from) return;
    var shift = 0;
    if (d.from < d.to && i > d.from && i <= d.to) shift = -d.heights[d.from];
    if (d.from > d.to && i < d.from && i >= d.to) shift = d.heights[d.from];
    r.style.transform = shift ? 'translateY(' + shift + 'px)' : '';
  });
}
function finishDrag(commit){
  var d = dragState;
  if (!d) return;
  dragState = null;
  clearInterval(d.timer);
  d.rows.forEach(function(r){ r.style.transform = ''; });
  d.row.classList.remove('lifted');
  document.body.classList.remove('dragging');
  suppressClickUntil = Date.now() + 400;
  if (commit && d.to !== d.from){
    var next = filtered.slice();
    var moved = next.splice(d.from, 1)[0];
    next.splice(d.to, 0, moved);
    commitOrder(next, d.to);
  } else if (d.viaHandle){
    var handle = d.row.querySelector('.drag');
    if (handle) handle.focus({ preventScroll: true });
  }
}
document.addEventListener('pointermove', function(e){
  if (pendingPress && e.pointerId === pendingPress.id){
    if (Math.abs(e.clientX - pendingPress.x) > 10 ||
        Math.abs(e.clientY - pendingPress.y) > 10){
      clearTimeout(pendingPress.timer);
      pendingPress = null;
    }
    return;
  }
  if (dragState && e.pointerId === dragState.id){
    e.preventDefault();
    dragState.lastY = e.clientY;
    updateDrag();
  }
}, { passive: false });
document.addEventListener('touchmove', function(e){
  if (dragState) e.preventDefault();   /* no scroll fight mid-drag */
}, { passive: false });
function endPointer(e, commit){
  if (pendingPress && e.pointerId === pendingPress.id){
    clearTimeout(pendingPress.timer);
    pendingPress = null;
  }
  if (dragState && e.pointerId === dragState.id) finishDrag(commit);
}
document.addEventListener('pointerup', function(e){ endPointer(e, true); });
document.addEventListener('pointercancel', function(e){ endPointer(e, false); });


/* ================= row menu (⋯) =================
   Full view / Keep / Remove / Review / Source. Opening it never
   starts playback; the row itself is the play control. */
var rowMenuTrack = null, rowMenuBtn = null;
function closeRowMenu(){
  if (!rowMenuTrack && $('rowMenu').hidden) return;
  $('rowMenu').hidden = true;
  if (rowMenuBtn && rowMenuBtn.isConnected){
    rowMenuBtn.setAttribute('aria-expanded', 'false');
    rowMenuBtn.focus({ preventScroll: true });
  }
  rowMenuTrack = null; rowMenuBtn = null;
}
function openRowMenu(t, btn){
  if (rowMenuTrack === t && !$('rowMenu').hidden){ closeRowMenu(); return; }
  rowMenuTrack = t; rowMenuBtn = btn || null;
  if (btn) btn.setAttribute('aria-expanded', 'true');
  var ev = evalOf(t);
  var pool = playableSources(t);
  var curLabel = (t === curTrack && curSource)
    ? platformLabel(curSource.platform)
    : (pool[0] ? platformLabel(pool[0].platform) : null);
  $('rowMenuTitle').textContent = t.t + ' — ' + t.a;
  $('rowMenuBody').innerHTML =
    '<button role="menuitem" data-rm="full">Full view</button>' +
    '<button role="menuitem" data-rm="keep" aria-pressed="' +
      String(ev === 'keep') + '">Keep</button>' +
    '<button role="menuitem" data-rm="remove" aria-pressed="' +
      String(ev === 'skip') + '">Remove</button>' +
    '<button role="menuitem" data-rm="review" aria-pressed="' +
      String(ev === 'review') + '">Review</button>' +
    (pool.length > 1
      ? '<button role="menuitem" data-rm="source">Source: ' +
        esc(curLabel) + ' ⇄</button>'
      : '');
  $('rowMenu').hidden = false;
  Array.prototype.forEach.call(
    $('rowMenuBody').querySelectorAll('[data-rm]'), function(b){
      b.onclick = function(){
        var act = b.dataset.rm;
        if (act === 'full'){ closeRowMenu(); openDetail(t); return; }
        if (act === 'source'){
          var nxt;
          if (t === curTrack){ nxt = nextSource(t); }
          else {
            var i0 = pool.indexOf(bestSource(t));
            nxt = pool[(i0 + 1) % pool.length];
          }
          closeRowMenu();
          if (nxt) play(t, nxt.platform, { scroll: false, ctx: 'row' });
          return;
        }
        if (act === 'remove'){
          var committed = evalOf(t) === 'keep' ||
                          ownership(t).k === 'owned';
          if (committed && !b.dataset.armed){
            b.dataset.armed = '1';
            b.textContent = 'Confirm remove?';
            showNote(evalOf(t) === 'keep' ? 'Kept.' : 'Owned.');
            setTimeout(function(){
              if (b.isConnected && b.dataset.armed){
                delete b.dataset.armed; b.textContent = 'Remove';
              }
            }, 4000);
            return;
          }
          if (t === curTrack) finalizeSession('remove');
          closeRowMenu();
          setEval(t, 'skip');
          return;
        }
        closeRowMenu();
        setEval(t, act);   /* keep | review */
      };
    });
  var first = $('rowMenuBody').querySelector('button');
  if (first) first.focus({ preventScroll: true });
}
$('rowMenuBackdrop').onclick = closeRowMenu;

/* ================= track detail (second level) =================
   Rows stay clean; everything about a track lives here: basic info,
   provenance, sources, ownership/download, cues, evaluation. */
function openDetail(t){
  if (!t) return;
  detailTrack = t;
  detailReturnFocus = document.activeElement;
  $('detail').hidden = false;
  renderDetail();
  $('detailPanel').scrollTop = 0;
  $('detailClose').focus({ preventScroll: true });
}
function closeDetail(){
  $('detail').hidden = true;
  detailTrack = null;
  if (detailReturnFocus && detailReturnFocus.isConnected)
    detailReturnFocus.focus({ preventScroll: true });
  detailReturnFocus = null;
}
function renderDetail(){
  var t = detailTrack;
  if (!t) return;
  var ev = evalOf(t), own = ownership(t);
  var isCur = t === curTrack;
  var facts = [];
  facts.push('Crate: <b>' + esc(crateLabel(t) || '—') + '</b>' +
    (t.g && t.g !== crateLabel(t) ? ' · ' + esc(t.g) : ''));
  facts.push('Evaluation: <b>' +
    esc(ev ? EVAL_LABEL[ev] : 'Unreviewed') + '</b>');
  facts.push('Ownership: <b>' + esc(own.label) + '</b>');
  if (t.bpm || t.cam)
    facts.push((t.bpm ? 'BPM: <b>' + esc(t.bpm) + '</b>' : '') +
      (t.bpm && t.cam ? ' · ' : '') +
      (t.cam ? 'Key: <b>' + esc(t.cam) + '</b>' +
        (t.key && t.key !== t.cam ? ' (' + esc(t.key) + ')' : '') : ''));
  if (t.rel) facts.push('Released: <b>' + esc(fmtDate(t.rel)) + '</b>');
  if (t.added) facts.push('Added: <b>' + esc(fmtDate(t.added)) + '</b>');
  if (t.pl) facts.push('Playlist: <b>' + esc(t.pl) + '</b>');
  if (t.q) facts.push('Quarantine');

  var prov = provHtml(t, true);
  var srcRows = sourcesOf(t).map(function(x, xi){
    var kind = x.playable === 'full' ? 'full-length'
      : x.playable === 'preview'
        ? (x.platform === 'spotify' ? '30s preview' : 'preview')
        : 'link only';
    if (x.download) kind += ' · download';
    else if (x.buy) kind += ' · buy';
    return '<div class="d-src"><span class="d-srcname">' +
      esc(platformLabel(x.platform)) +
      ' <span class="d-srckind">' + esc(kind) +
      (isCur && curSource === x ? ' · current' : '') + '</span></span>' +
      (embeddable(x)
        ? '<button data-dplay="' + xi + '">' +
          (isCur && curSource === x && isPlaying ? '❙❙' : '▶ Play') +
          '</button>' : '') +
      (x.url ? '<a target="_blank" rel="noopener" href="' + esc(x.url) +
        '">Open ↗</a>' : '') + '</div>';
  }).join('');

  var dlRows = downloadCandidates(t).map(function(c){
    return '<div class="d-src"><span class="d-srcname">' +
      esc(c.kind === 'free' ? 'Free download' : 'Buy' +
        (c.quality ? ' · ' + c.quality : '')) +
      ' <span class="d-srckind">' + esc(platformLabel(c.platform)) +
      '</span></span><a target="_blank" rel="noopener" href="' +
      esc(c.url) + '">Open ↗</a></div>';
  }).join('');

  var cues = cuesOf(t);
  var cueRows = cues.map(function(c){
    return '<div class="cuerow"><button class="ct" data-dcue="' + c.sec +
      '">⚑ ' + fmtTime(c.sec) + ' ' + esc(c.label) + '</button>' +
      '<button class="cdel" data-dcue-del="' + c.sec +
      '" data-dcue-label="' + esc(c.label) + '" aria-label="Remove ' +
      esc(c.label) + ' cue at ' + fmtTime(c.sec) + '">×</button></div>';
  }).join('');
  var skipN = skipSignalCount(t), sg = signalStore[trackId(t)];
  var suggest = (skipN >= 3 && ev !== 'skip' &&
      !(sg && sg.dismissedAt >= skipN))
    ? '<p class="d-note">Skipped ' + skipN + '× ' +
      '<button data-dsuggest-remove style="background:none;border:0;padding:0 0 0 14px;color:var(--acc);cursor:pointer;font-size:13px">Remove</button>' +
      '<button data-dsuggest-dismiss style="background:none;border:0;padding:0 0 0 14px;color:var(--mut);cursor:pointer;font-size:13px">Keep</button></p>'
    : '';

  $('detailBody').innerHTML =
    '<div class="d-title">' + esc(t.t) + '</div>' +
    '<div class="d-artist">' + esc(t.a) + '</div>' +
    '<div class="d-actions">' +
      '<button class="d-play" data-dtoggle>' +
        (isCur && isPlaying ? '❙❙ Pause' : '▶ Play') + '</button>' +
      '<button data-deval="keep" aria-pressed="' + String(ev === 'keep') +
        '">Keep</button>' +
      '<button data-deval="remove" aria-pressed="' + String(ev === 'skip') +
        '">Remove</button>' +
      '<button data-deval="review" aria-pressed="' + String(ev === 'review') +
        '">Review</button>' +
    '</div>' + suggest +
    '<div class="d-sec"><div class="d-facts">' + facts.join('<br>') +
      '</div></div>' +
    (prov
      ? '<div class="d-sec"><h3>Provenance</h3><div class="d-facts">' +
        '<span class="provnow">' + prov + '</span></div></div>' : '') +
    (srcRows
      ? '<div class="d-sec"><h3>Sources</h3>' + srcRows + '</div>' : '') +
    (dlRows
      ? '<div class="d-sec"><h3>Download</h3>' + dlRows + '</div>' : '') +
    ((cueRows || isCur)
      ? '<div class="d-sec"><h3>Hot cues</h3>' + cueRows +
        (isCur
          ? '<div class="d-actions"><span class="d-note">' +
            fmtTime(posSec) + '</span>' +
            ['intro','drop','break','outro'].map(function(l){
              return '<button data-dmark="' + l + '">' + l + '</button>';
            }).join('') + '</div>'
          : '') +
        '</div>'
      : '');

  var body = $('detailBody');
  body.querySelector('[data-dtoggle]').onclick = function(){
    if (t === curTrack) togglePlay();
    else play(t, null, { ctx: 'detail' });
    renderDetail();
  };
  Array.prototype.forEach.call(body.querySelectorAll('[data-deval]'),
    function(b){
      b.onclick = function(){
        if (b.dataset.deval !== 'remove'){
          setEval(t, b.dataset.deval);
          renderDetail();
          return;
        }
        var committed = evalOf(t) === 'keep' || ownership(t).k === 'owned';
        if (committed && !b.dataset.armed){
          b.dataset.armed = '1';
          b.textContent = 'Confirm remove?';
          showNote(evalOf(t) === 'keep' ? 'Kept.' : 'Owned.');
          setTimeout(function(){
            if (b.isConnected && b.dataset.armed){
              delete b.dataset.armed; b.textContent = 'Remove';
            }
          }, 4000);
          return;
        }
        if (t === curTrack) finalizeSession('remove');
        setEval(t, 'skip');
        renderDetail();
      };
    });
  Array.prototype.forEach.call(body.querySelectorAll('[data-dplay]'),
    function(b){
      b.onclick = function(){
        var x = sourcesOf(t)[+b.dataset.dplay];
        if (x) play(t, x.platform, { ctx: 'detail' });
        renderDetail();
      };
    });
  Array.prototype.forEach.call(body.querySelectorAll('[data-dcue]'),
    function(b){
      b.onclick = function(){
        var sec = +b.dataset.dcue;
        if (t === curTrack && curSrc) seekToSec(sec, 'cue');
        else play(t, null, { startSec: sec, ctx: 'detail' });
      };
    });
  Array.prototype.forEach.call(body.querySelectorAll('[data-dcue-del]'),
    function(b){
      b.onclick = function(){
        deleteCue(t, +b.dataset.dcueDel, b.dataset.dcueLabel);
        renderCueRow(); renderDetail();
      };
    });
  Array.prototype.forEach.call(body.querySelectorAll('[data-dmark]'),
    function(b){
      b.onclick = function(){
        if (curEngine === 'bandcamp' || curEngine === 'audius'){
          showNote('No timestamp.');
          return;
        }
        var at = cueNow();
        addCue(t, b.dataset.dmark, at);
        renderCueRow(); renderDetail();
        showNote('⚑ ' + fmtTime(at) + ' ' + b.dataset.dmark);
      };
    });
  var sr = body.querySelector('[data-dsuggest-remove]');
  if (sr) sr.onclick = function(){
    if (t === curTrack) finalizeSession('remove');
    setEval(t, 'skip'); renderDetail();
  };
  var sd = body.querySelector('[data-dsuggest-dismiss]');
  if (sd) sd.onclick = function(){
    signalsOf(t).dismissedAt = skipSignalCount(t);
    persistSignals(); apply(); renderDetail();
  };
}
$('detailClose').onclick = closeDetail;
$('detailBackdrop').onclick = closeDetail;

/* ================= queue view ================= */
function queueIndex(){ return queue.indexOf(curTrack); }
/* ================= note ================= */
var noteTimer = null;
function showNote(html, sticky){
  var n = $('note');
  if (!html){ n.style.display = 'none'; $('noteInner').innerHTML = ''; return; }
  $('noteInner').innerHTML = html;
  n.style.display = 'block';
  clearTimeout(noteTimer);
  if (!sticky) noteTimer = setTimeout(function(){ showNote(''); }, 7000);
}

/* ================= playback: plain embeds, born in the tap =================
   No native player UI, no iframe_api/controller scripts (their async
   onReady/play() lands outside the user gesture, which is exactly
   what iOS refuses). Every track destroy-creates one plain embed
   iframe synchronously inside the tap, as the full-screen
   low-opacity background visual. YouTube: autoplay=1&mute=1 (muted
   autoplay is always allowed, so the playhead rolls), unmute
   attempted once rolling and again in-gesture from bar Play via
   postMessage. State/position: listening handshake + infoDelivery,
   wall-clock fallback. Stall >3s: retry www.youtube.com once, then
   ⚠ + auto-cycle source. */
function destroyPlayer(){
  clearTimeout(endTimer); endTimer = null;
  clearTimeout(ytWatchdog); ytWatchdog = null;
  clearInterval(ytHandshake); ytHandshake = null; ytReadyNode = null;
  scWidget = null; spLast = null; audioNode = null; needsUnmute = false;
  Array.prototype.forEach.call(
    document.querySelectorAll('#embed iframe, #embed audio'), function(n){
      if (n.tagName === 'AUDIO'){
        try { n.pause(); } catch(e){}
        n.removeAttribute('src');
        try { n.load(); } catch(e){}
      }
      n.remove();
    });
  curNode = null;
  var emb = $('embed');
  if (emb) emb.innerHTML = '';
}
function showSlot(which){
  $('embed').dataset.platform = which || '';
  document.body.classList.toggle('has-video',
    !!which && which !== 'none');
  document.body.classList.remove('has-embed', 'has-sp');
  if (!which || which === 'none')
    $('bgVideo').classList.remove('settle');
}
function setGhost(t){
  $('ghostArtist').textContent = t ? t.a : '';
  var bits = [];
  if (t && t.bpm) bits.push(t.bpm + ' BPM');
  if (t && t.cam) bits.push(t.cam);
  $('ghostMeta').textContent = bits.join('  ·  ');
}
function noteLoad(platform, id, t){
  window.__lastLoad = { platform: platform, id: id || null,
    track: t ? t.t : null, artist: t ? t.a : null,
    tidx: t ? t._idx : null };
  var bar = $('bar');
  if (bar){
    bar.dataset.nowPlatform = platform || '';
    bar.dataset.nowId = id || '';
    bar.dataset.nowTidx = t ? String(t._idx) : '';
  }
}
function mountIframe(url, title, platform, id, t){
  var f = document.createElement('iframe');
  f.title = title;
  /* Attributes before src, node in DOM before navigation: autoplay
     delegation and referrer policy must be in place when it loads. */
  f.setAttribute('allow',
    'autoplay; encrypted-media; picture-in-picture');
  f.setAttribute('allowfullscreen', '');
  f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  f.dataset.platform = platform;
  f.dataset.id = id || '';
  if (t) f.dataset.tidx = String(t._idx);
  $('embed').appendChild(f);
  curNode = f;
  f.src = url;
  return f;
}
/* YouTube commands: postMessage to the current iframe only,
   synchronously inside whatever tap issued them. */
function ytSend(payload){
  if (!curNode || curNode.tagName !== 'IFRAME' ||
      !curNode.contentWindow) return;
  try {
    curNode.contentWindow.postMessage(JSON.stringify(payload), '*');
  } catch(e){}
}
function ytPost(func, args){
  if (curSrc !== 'youtube') return;
  ytSend({ event: 'command', func: func, args: args || [] });
}
function ytStateChanged(state){
  ytState = state; setDbg();
  if (curSrc !== 'youtube') return;
  if (state === 1){
    ytSawPlaying = true; consecutiveSkips = 0;
    if (userPaused && Date.now() - userPausedAt < 2500){
      ytPost('pauseVideo', []); return;
    }
    if (needsUnmute){
      if (ytMuted === false){
        needsUnmute = false; userPaused = false;
        isPlaying = true; syncTransport();
      } else if (!ytAutoUnmuteAt){
        /* Muted roll confirmed: try to unmute right away. If iOS
           refuses, it either keeps rolling muted (bar ▶ = tap for
           sound) or pauses, which the state-2 branch below undoes
           by resuming the muted roll. */
        ytAutoUnmuteAt = Date.now(); ytUnmuteSentAt = ytAutoUnmuteAt;
        ytPost('unMute', []);
        ytPost('setVolume', [userVol]);
        ytPost('playVideo', []);
      }
      syncProgress();
      return;
    }
    userPaused = false;
    isPlaying = true; syncTransport();
  } else if (state === 2){
    if (needsUnmute && ytAutoUnmuteAt &&
        Date.now() - ytAutoUnmuteAt < 2500 && !userPaused){
      ytPost('mute', []);
      ytPost('playVideo', []);
      return;
    }
    if (isPlaying){ isPlaying = false; syncTransport(); }
  } else if (state === 0){
    if (Date.now() - playStartedAt < 1200 && posSec < 2) return;
    isPlaying = false; syncTransport(); onTrackEnded();
  } else if (state === -1 || state === 5){
    if (isPlaying && !needsUnmute){ isPlaying = false; syncTransport(); }
  }
  /* state 3 (buffering): debug readout only */
}
function handleYtInfo(info){
  if (!info || curSrc !== 'youtube') return;
  lastInfoAt = Date.now();
  if (typeof info.currentTime === 'number'){
    posSec = info.currentTime; lastEnginePosAt = lastInfoAt;
    posBase = posSec; posBaseAt = lastInfoAt;
  }
  if (typeof info.duration === 'number' && info.duration > 0)
    durSec = info.duration;
  if (typeof info.muted === 'boolean'){
    ytMuted = info.muted;
    if (!info.muted && needsUnmute &&
        (info.playerState === 1 || ytState === 1) && !userPaused){
      needsUnmute = false; isPlaying = true; syncTransport();
    } else if (info.muted && !needsUnmute && ytUnmuteSentAt &&
               Date.now() - ytUnmuteSentAt > 1500 &&
               ytState === 1 && !userPaused && userVol > 0){
      /* Unmute was sent but never took: bar goes back to ▶ so the
         next tap retries it inside a fresh gesture. */
      needsUnmute = true; isPlaying = false; syncTransport();
    }
  }
  if (typeof info.playerState === 'number')
    ytStateChanged(info.playerState);
  syncProgress();
}
function armYtHandshake(f){
  var tries = 0;
  var hello = function(){
    if (curNode !== f || ytReadyNode === f || ++tries > 30){
      clearInterval(ytHandshake); ytHandshake = null; return;
    }
    ytSend({ event: 'listening', id: 'yt-embed', channel: 'widget' });
  };
  f.addEventListener('load', function(){ if (curNode === f) hello(); });
  clearInterval(ytHandshake);
  ytHandshake = setInterval(hello, 400);
}
function armYtWatchdog(t, src, host){
  var token = playToken;
  clearTimeout(ytWatchdog);
  ytWatchdog = setTimeout(function(){
    if (token !== playToken || curSrc !== 'youtube' ||
        userPaused || ytSawPlaying) return;
    if (ytState === 3 && !ytBufferExtended){
      ytBufferExtended = true;
      armYtWatchdog(t, src, host);
      return;
    }
    if (!ytRetriedDomain){
      ytRetriedDomain = true;
      var at = posSec || pendingSeekSec || 0;
      destroyPlayer();
      playYouTube(t, src, at, 'www.youtube.com');
      return;
    }
    srcWarn = true; updateSrcToggle();
    var alt = playableSources(t).filter(function(x){
      return triedSrcs.indexOf(x) < 0;
    })[0];
    if (alt){
      showNote(platformLabel(alt.platform) + '.');
      play(t, alt.platform, { fromError: true, keepNote: true });
    } else {
      showNote('⚠ ' + platformLabel('youtube') + '.');
    }
  }, 3000);
}
/* Wall-clock playhead fallback: infoDelivery/engine updates win
   whenever they arrive; between them (or if they stop), a playing
   state still advances the playhead. */
function startClock(){
  if (clockTimer) return;
  lastTickAt = Date.now();
  clockTimer = setInterval(function(){
    var now = Date.now(), delta = (now - lastTickAt) / 1000;
    lastTickAt = now;
    if (!curTrack || delta <= 0 || delta > 2) return;
    if (curSrc === 'youtube' && ytState === 1 && now - lastInfoAt > 900){
      /* anchored to the last reported position, so the fallback
         catches up instead of lagging the stale window */
      posSec = posBase + (now - posBaseAt) / 1000;
    } else if (isPlaying && curNode && curNode.tagName === 'IFRAME' &&
               (curEngine === 'bandcamp' || curEngine === 'audius')){
      posSec = (now - playStartedAt) / 1000;
    } else if (isPlaying &&
               (curSrc === 'spotify' || curSrc === 'soundcloud') &&
               now - lastEnginePosAt > 1200){
      posSec = posBase + (now - posBaseAt) / 1000;
    } else return;
    if (durSec > 0 && posSec > durSec) posSec = durSec;
    syncProgress();
  }, 250);
}
function playYouTube(t, src, startSec, host){
  showSlot('youtube');
  noteLoad('youtube', src.id, t);
  needsUnmute = true; ytMuted = null; ytSawPlaying = false;
  ytAutoUnmuteAt = 0; ytUnmuteSentAt = 0;
  ytState = null; setDbg();
  isPlaying = false;
  var f = mountIframe(
    'https://' + (host || 'www.youtube-nocookie.com') + '/embed/' +
    src.id +
    '?autoplay=1&mute=1&playsinline=1&controls=0&rel=0' +
    '&modestbranding=1&iv_load_policy=3&fs=0&disablekb=1' +
    '&enablejsapi=1' +
    (startSec ? '&start=' + Math.floor(startSec) : ''),
    'YouTube player', 'youtube', src.id, t);
  f.id = 'yt-embed';
  armYtHandshake(f);
  armYtWatchdog(t, src, host);
}
function spUpdate(pl){
  if (curSrc !== 'spotify' || !pl) return;
  posSec = (pl.position || 0) / 1000;
  durSec = (pl.duration || 0) / 1000;
  lastEnginePosAt = Date.now();
  posBase = posSec; posBaseAt = lastEnginePosAt;
  var wasPlaying = isPlaying;
  isPlaying = !pl.isPaused;
  if (isPlaying) consecutiveSkips = 0;
  syncTransport(); syncProgress();
  if (wasPlaying && pl.isPaused && durSec > 0 &&
      (posSec >= durSec - 1 ||
       (spLast && spLast.pos > durSec - 2 && posSec < 1)))
    onTrackEnded();
  spLast = { pos: posSec, dur: durSec };
}
function playSpotify(t, src){
  showSlot('spotify');
  noteLoad('spotify', src.id, t);
  mountIframe(
    'https://open.spotify.com/embed/track/' + src.id +
    '?utm_source=generator',
    'Spotify player', 'spotify', src.id, t);
  isPlaying = false;
}
function scEmbedUrl(url){
  return 'https://w.soundcloud.com/player/?url=' + encodeURIComponent(url) +
    '&auto_play=true&visual=true&show_artwork=true&show_comments=false' +
    '&show_user=false&show_reposts=false&show_teaser=false&buying=false' +
    '&sharing=false&download=false&color=%23d7ff3f';
}
function scSend(method, value){
  if (scWidget && typeof scWidget[method] === 'function'){
    try { scWidget[method](value); return; } catch(e){}
  }
  if (curNode && curNode.tagName === 'IFRAME' && curNode.contentWindow){
    try {
      curNode.contentWindow.postMessage(
        JSON.stringify({ method: method, value: value }), '*');
    } catch(e){}
  }
}
function bindSC(node){
  if (curNode !== node || !(window.SC && SC.Widget)) return;
  scWidget = SC.Widget(node);
  var E = SC.Widget.Events;
  scWidget.bind(E.READY, function(){
    if (curNode !== node) return;
    try { scWidget.setVolume(userVol); } catch(e){}
    if (pendingSeekSec)
      try { scWidget.seekTo(pendingSeekSec * 1000); } catch(e){}
    try { scWidget.getDuration(function(ms){
      if (curNode === node){ durSec = ms / 1000; syncProgress(); }
    }); } catch(e){}
  });
  scWidget.bind(E.PLAY, function(){
    if (curNode !== node) return;
    isPlaying = true; consecutiveSkips = 0; syncTransport();
  });
  scWidget.bind(E.PAUSE, function(){
    if (curNode !== node) return;
    isPlaying = false; syncTransport();
  });
  scWidget.bind(E.PLAY_PROGRESS, function(e){
    if (curNode !== node || !e) return;
    posSec = (e.currentPosition || 0) / 1000;
    lastEnginePosAt = Date.now();
    posBase = posSec; posBaseAt = lastEnginePosAt;
    syncProgress();
  });
  scWidget.bind(E.FINISH, function(){
    if (curNode !== node) return;
    isPlaying = false; syncTransport(); onTrackEnded();
  });
  scWidget.bind(E.ERROR, function(){
    if (curNode === node) onEngineError();
  });
}
function loadSCApi(node){
  if (window.SC && SC.Widget){ bindSC(node); return; }
  var old = document.getElementById('sc-api');
  if (old){
    old.addEventListener('load', function(){ bindSC(node); });
    return;
  }
  var sc = document.createElement('script');
  sc.id = 'sc-api'; sc.src = 'https://w.soundcloud.com/player/api.js';
  sc.async = true;
  sc.onload = function(){ bindSC(node); };
  document.head.appendChild(sc);
}
function playSoundCloud(t, src, startSec){
  pendingSeekSec = startSec || 0;
  showSlot('soundcloud');
  noteLoad('soundcloud', src.id || src.url, t);
  var url = src.url || ('https://api.soundcloud.com/tracks/' + src.id);
  var f = mountIframe(scEmbedUrl(url), 'SoundCloud player',
    'soundcloud', src.id || src.url, t);
  isPlaying = true;
  loadSCApi(f);
}
/* Native audio: a fresh <audio> per track, play() in the tap. */
function playNative(t, src, streamUrl, startSec){
  showSlot('audio');
  noteLoad(src.platform, streamUrl, t);
  var a = document.createElement('audio');
  a.autoplay = true;
  a.preload = 'auto';
  a.volume = userVol / 100;
  a.dataset.platform = src.platform;
  a.dataset.id = streamUrl || '';
  a.dataset.tidx = String(t._idx);
  a.addEventListener('play', function(){
    if (curNode !== a) return;
    isPlaying = true; consecutiveSkips = 0; syncTransport();
  });
  a.addEventListener('pause', function(){
    if (curNode !== a) return;
    isPlaying = false; syncTransport();
  });
  a.addEventListener('loadedmetadata', function(){
    if (curNode !== a) return;
    durSec = a.duration || 0;
    if (pendingSeekSec){ try { a.currentTime = pendingSeekSec; } catch(e){} }
    syncProgress();
  });
  a.addEventListener('timeupdate', function(){
    if (curNode !== a) return;
    posSec = a.currentTime || 0;
    durSec = a.duration || durSec;
    lastEnginePosAt = Date.now();
    posBase = posSec; posBaseAt = lastEnginePosAt;
    syncProgress();
  });
  a.addEventListener('ended', function(){
    if (curNode !== a) return;
    isPlaying = false; syncTransport(); onTrackEnded();
  });
  a.addEventListener('error', function(){
    if (curNode !== a || !curTrack) return;
    var m = String(a.dataset.id || '')
      .match(/api\.audius\.co\/v1\/tracks\/([^/]+)\/stream/);
    if (curSrc === 'audius' && m && !a._auEmbedTried){
      a._auEmbedTried = true;
      var track = curTrack;
      destroyPlayer();
      curEngine = 'audius';
      showSlot('audius');
      mountIframe('https://audius.co/embed/track/' + m[1] +
        '?flavor=compact', 'Audius player', 'audius', m[1], track);
      isPlaying = true; syncTransport();
      return;
    }
    onEngineError();
  }, true);
  $('embed').appendChild(a);
  curNode = a;
  audioNode = a;
  a.src = streamUrl;
  isPlaying = true;
  var pr = a.play();
  if (pr && pr.catch) pr.catch(function(){
    if (curNode === a && !a.error){
      isPlaying = false; syncTransport();
    }
  });
}
function playAudius(t, src, startSec){
  if (src.stream){ playNative(t, src, src.stream, startSec); return; }
  if (src.id){
    playNative(t, src,
      'https://api.audius.co/v1/tracks/' + src.id + '/stream', startSec);
    return;
  }
  showSlot('audius');
  noteLoad('audius', src.url, t);
  var slug = String(src.url || '').replace(/\/+$/, '').split('/').pop();
  mountIframe('https://audius.co/embed/track/' + slug + '?flavor=compact',
    'Audius player', 'audius', slug, t);
  isPlaying = true;
}
/* Bandcamp: fresh EmbeddedPlayer per track, no JS control API;
   playhead runs on the wall clock, queue advance on known duration. */
function playBandcamp(t, src){
  showSlot('bandcamp');
  noteLoad('bandcamp', src.id || src.embed || src.url, t);
  var embed = src.embed || ('https://bandcamp.com/EmbeddedPlayer/track=' +
    src.id + '/size=large/bgcol=333333/linkcol=d7ff3f/tracklist=false/' +
    'transparent=true/');
  embed = embed.replace('size=small', 'size=large');
  if (embed.indexOf('tracklist=') < 0)
    embed = embed.replace(/\/?$/, '/tracklist=false/');
  mountIframe(embed, 'Bandcamp player', 'bandcamp',
    src.id || src.embed || src.url, t);
  isPlaying = true; consecutiveSkips = 0;
  if (src.duration){
    durSec = src.duration; syncProgress();
    var token = playToken;
    endTimer = setTimeout(function(){
      if (token === playToken && curEngine === 'bandcamp'){
        isPlaying = false; syncTransport(); onTrackEnded();
      }
    }, src.duration * 1000);
  }
}
/* State from the current embed only: a message whose source window
   is not the mounted node's window is from a detached player and is
   ignored, so a previous track can never drive the UI or queue. */
window.addEventListener('message', function(e){
  if (!curNode || curNode.tagName !== 'IFRAME' ||
      e.source !== curNode.contentWindow) return;
  var d = e.data;
  if (typeof d === 'string'){ try { d = JSON.parse(d); } catch(err){ return; } }
  if (!d) return;
  if (curSrc === 'youtube'){
    if (!/youtube(-nocookie)?\.com$/.test(
          String(e.origin || '').replace(/^https?:\/\//, ''))) return;
    ytReadyNode = curNode;
    clearInterval(ytHandshake); ytHandshake = null;
    if (d.event === 'onError'){ onEngineError(); return; }
    if (d.event === 'onStateChange') ytStateChanged(d.info);
    else if (d.event === 'infoDelivery' && d.info) handleYtInfo(d.info);
  } else if (curSrc === 'spotify'){
    if (String(e.origin || '').indexOf('open.spotify.com') < 0) return;
    if (d.type !== 'playback_update' || !d.payload) return;
    spUpdate(d.payload);
  }
});
function nextSource(t){
  var pool = playableSources(t);
  if (pool.length < 2) return null;
  var i = pool.indexOf(curSource);
  return pool[(i + 1) % pool.length];
}
function updateSrcToggle(){
  var tog = $('srcToggle');
  if (!tog) return;
  var nxt = curTrack ? nextSource(curTrack) : null;
  if (curSource){
    tog.style.display = '';
    tog.textContent = platformLabel(curSrc) +
      (srcWarn ? ' ⚠' : '') +
      (curSource.playable === 'preview'
        ? (curSrc === 'spotify' ? ' · 30s' : ' · preview') : '') +
      (nxt ? ' ⇄' : '');
    tog.disabled = !nxt;
    tog.setAttribute('aria-label', 'Source: ' + platformLabel(curSrc) +
      (nxt ? '. Tap for ' + platformLabel(nxt.platform) : ''));
  } else tog.style.display = 'none';
}
function play(t, src, opts){
  if (!t) return;
  opts = opts || {};
  if (curTrack && curTrack !== t)
    finalizeSession(opts.ctx || (opts.fromError ? 'error' : 'switch'));
  if (t !== curTrack || opts.restart)
    beginSession(t, opts.ctx || 'play');
  var token = ++playToken;
  playStartedAt = Date.now();
  endedHandledFor = -1;
  curTrack = t;
  var pool = playableSources(t);
  curSource = (src && pool.filter(function(x){ return x.platform === src; })[0]) ||
    pool[0] || null;
  curSrc = curSource ? curSource.platform : null;
  curEngine = !curSource ? null
    : (curSrc === 'audio' || curSrc === 'beatport' ||
       curSrc === 'traxsource' || curSrc === 'audius') ? 'audio'
    : curSrc;
  if (!opts.keepNote) showNote('');
  userPaused = false; isPlaying = false;
  posSec = 0; durSec = 0;
  ytState = null; ytSawPlaying = false; ytRetriedDomain = false;
  ytBufferExtended = false; ytMuted = null; srcWarn = false;
  lastInfoAt = 0; lastEnginePosAt = 0; posBase = 0; posBaseAt = 0; setDbg();
  if (!opts.fromError) triedSrcs = [];
  if (curSource && triedSrcs.indexOf(curSource) < 0) triedSrcs.push(curSource);
  pendingSeekSec = opts.startSec || 0;
  if (opts.ctx !== 'resume') pausedAtSec = 0;

  /* Destroy-create, every track, synchronously in this tap: the new
     embed is born inside the gesture that asked for it. Prev/next
     and auto-advance come through here too. */
  destroyPlayer();
  startClock();
  setGhost(t);
  if (curSrc === 'youtube') playYouTube(t, curSource, pendingSeekSec);
  else if (curSrc === 'spotify') playSpotify(t, curSource);
  else if (curSrc === 'soundcloud') playSoundCloud(t, curSource, pendingSeekSec);
  else if (curSrc === 'audius') playAudius(t, curSource, pendingSeekSec);
  else if (curSrc === 'bandcamp') playBandcamp(t, curSource);
  else if (curSource) playNative(t, curSource, curSource.stream, pendingSeekSec);
  else {
    showSlot('none');
    noteLoad(null, null, t);
    showNote('No player.');
  }
  if (curSource) pulseVideo();

  $('barTitle').textContent = t.t;
  var dj = [];
  if (t.bpm) dj.push(t.bpm);
  if (t.cam) dj.push(t.cam);
  $('barArtist').innerHTML = esc(t.a) +
    (dj.length ? ' · <span class="dj">' + esc(dj.join(' · ')) + '</span>' : '');
  updateSrcToggle();
  $('seek').disabled = !(curEngine === 'youtube' ||
    curEngine === 'soundcloud' || curEngine === 'audio' ||
    curEngine === 'spotify');
  $('vol').style.display = (curEngine === 'youtube' ||
    curEngine === 'soundcloud' || curEngine === 'audio') ? '' : 'none';
  document.body.classList.add('has-track');
  $('cueRow').hidden = false;
  renderCueRow();
  renderMeta(t);
  markPlaying(!!opts.scroll);
  syncTransport(); syncProgress();
  setMediaSession(t);
}
/* A source failed (embed-blocked video, dead stream, unresolved
   Audius link): fall through to the track's next source, otherwise
   skip to the next playable track so the queue never stalls. */
function onEngineError(){
  var t = curTrack;
  if (!t) return;
  consecutiveSkips++;
  var alt = playableSources(t).filter(function(x){
    return triedSrcs.indexOf(x) < 0;
  })[0];
  if (alt && consecutiveSkips <= 12){
    showNote(platformLabel(alt.platform) + '.');
    play(t, alt.platform, { fromError: true, keepNote: true });
    return;
  }
  if (consecutiveSkips > 12){
    showNote('Paused.', true);
    isPlaying = false; syncTransport();
    return;
  }
  showNote('Skipping.');
  step(1, true);
}
function onTrackEnded(){
  if (endedHandledFor === playToken) return;   /* ended + fade + poll */
  endedHandledFor = playToken;
  if (session && session.track === curTrack && !session.completed){
    session.completed = true;
    signalsOf(curTrack).completions++;
    persistSignals();
  }
  if (!autoOn) return;
  step(1, true);
}

/* ================= queue stepping =================
   The queue is the full displayed Inbox/Crates list. Auto-next and
   next/prev walk it and wrap at the ends, so a crate keeps playing
   instead of stopping after the track you started on. */
function syncQueue(){
  if (!filtered.length) return;
  if (curTrack && filtered.indexOf(curTrack) < 0 &&
      queue.indexOf(curTrack) >= 0) return;  /* keep its queue place */
  queue = (curTrack && filtered.indexOf(curTrack) < 0)
    ? [curTrack].concat(filtered) : filtered.slice();
}
function step(dir, auto){
  syncQueue();
  if (!queue.length){ if (auto) showNote('Nothing playable.'); return; }
  var i = queueIndex();
  if (i < 0){
    var first = dir > 0 ? queue.filter(playable)[0]
                        : queue.filter(playable).slice(-1)[0];
    if (first) play(first, null, { scroll: true,
      ctx: auto ? 'auto-next' : 'skip-next' });
    return;
  }
  for (var k = 1; k <= queue.length; k++){
    var j = ((i + dir * k) % queue.length + queue.length) % queue.length;
    if (!playable(queue[j]) || queue[j] === curTrack) continue;
    play(queue[j], null, { scroll: true,
      ctx: auto ? 'auto-next' : 'skip-next' });
    return;
  }
  isPlaying = false; syncTransport();
  showNote('End.');
}
function togglePlay(){
  if (!curTrack){
    syncQueue();
    var first = queue.filter(playable)[0];
    if (first) play(first, null, { scroll: true });
    return;
  }
  if (!curSrc){ showNote('No player.'); return; }
  if (!curNode){
    /* Paused by destroying a no-API embed: recreate it. */
    if (userPaused){
      userPaused = false;
      play(curTrack, curSrc, { startSec: pausedAtSec, ctx: 'resume' });
    }
    return;
  }
  if (needsUnmute){
    /* Muted roll is already playing silently: unmute + play,
       postMessage synchronously inside this tap. */
    needsUnmute = false;
    userPaused = false;
    ytUnmuteSentAt = Date.now();
    ytPost('unMute', []);
    ytPost('setVolume', [userVol]);
    ytPost('playVideo', []);
    isPlaying = true; syncTransport();
    return;
  }
  if (curNode.tagName === 'AUDIO'){
    if (curNode.paused){
      userPaused = false;
      var pr = curNode.play();
      if (pr && pr.catch) pr.catch(function(){});
      isPlaying = true; syncTransport();
    } else {
      userPaused = true; userPausedAt = Date.now(); curNode.pause();
      isPlaying = false; syncTransport();
    }
  } else if (curSrc === 'youtube'){
    userPaused = isPlaying;
    if (userPaused) userPausedAt = Date.now();
    ytPost(isPlaying ? 'pauseVideo' : 'playVideo', []);
    isPlaying = !isPlaying; syncTransport();
  } else if (curSrc === 'soundcloud'){
    userPaused = isPlaying;
    if (userPaused) userPausedAt = Date.now();
    scSend(isPlaying ? 'pause' : 'play');
    isPlaying = !isPlaying; syncTransport();
  } else if (curSrc === 'spotify'){
    userPaused = isPlaying;
    if (userPaused) userPausedAt = Date.now();
    if (curNode.contentWindow){
      try {
        curNode.contentWindow.postMessage({ command: 'toggle' }, '*');
      } catch(e){}
    }
    isPlaying = !isPlaying; syncTransport();
  } else if (isPlaying){
    /* Bandcamp / Audius embed: no pause API, removing the node is
       the pause; resume recreates the same source. */
    pausedAtSec = posSec;
    userPaused = true; userPausedAt = Date.now();
    destroyPlayer();
    showSlot('none');
    isPlaying = false; syncTransport();
  } else {
    userPaused = false;
    play(curTrack, curSrc, { startSec: pausedAtSec, ctx: 'resume' });
  }
}
/* ================= transport UI / progress ================= */
function cueNow(){
  if (posSec > 0) return posSec;
  if (isPlaying && playingSince)
    return Math.max(0, (Date.now() - playingSince) / 1000);
  return posSec || 0;
}
function syncTransport(){
  if (isPlaying && !wasPlayingState) playingSince = Date.now();
  wasPlayingState = isPlaying;
  var b = $('playPause');
  b.textContent = isPlaying ? '❙❙' : '▶';
  b.classList.toggle('playing', isPlaying);
  b.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
  try {
    if ('mediaSession' in navigator)
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
  } catch(e){}
  markPlaying(false);
  if (detailTrack && !$('detail').hidden){
    var dp = document.querySelector('[data-dtoggle]');
    if (dp) dp.textContent =
      detailTrack === curTrack && isPlaying ? '❙❙ Pause' : '▶ Play';
  }
}
function renderCueRow(){
  if (!curTrack) return;
  $('cueTime').textContent = fmtTime(cueNow());
  var n = cuesOf(curTrack).length;
  $('cueCount').textContent = n ? n : '';
}
function syncProgress(){
  if (session && session.track === curTrack){
    if (posSec > session.maxPos) session.maxPos = posSec;
    if (durSec > 0) session.dur = durSec;
  }
  $('tCur').textContent = fmtTime(posSec);
  if (curTrack && !$('cueRow').hidden)
    $('cueTime').textContent = fmtTime(cueNow());
  $('tDur').textContent = fmtTime(durSec);
  if (!seeking && durSec > 0) $('seek').value = Math.round(posSec / durSec * 1000);
  if (!durSec) $('seek').value = 0;
}
function engineVolume(v){
  try {
    if (curSrc === 'youtube') ytPost('setVolume', [v]);
    else if (curSrc === 'soundcloud') scSend('setVolume', v);
    else if (curNode && curNode.tagName === 'AUDIO')
      curNode.volume = Math.max(0, Math.min(100, v)) / 100;
  } catch(e){}
}

function setMediaSession(t){
  try {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.t, artist: t.a, album: crateLabel(t) || 'Reel dig'
    });
    navigator.mediaSession.setActionHandler('play', function(){
      if (!isPlaying) togglePlay();
    });
    navigator.mediaSession.setActionHandler('pause', function(){
      if (isPlaying) togglePlay();
    });
    navigator.mediaSession.setActionHandler('nexttrack', function(){ step(1, false); });
    navigator.mediaSession.setActionHandler('previoustrack', function(){ step(-1, false); });
  } catch(e){}
}

/* ================= meta ================= */
function renderMeta(t){
  /* Track info lives in the detail sheet now; refresh it if open. */
  if (detailTrack && !$('detail').hidden) renderDetail();
}

/* ================= controls ================= */
$('playPause').onclick = togglePlay;
$('next').onclick = function(){ step(1, false); };
$('prev').onclick = function(){
  /* player convention: restart if we're well into the track */
  if (posSec > 3 && (curEngine === 'youtube' || curEngine === 'audio' ||
      curEngine === 'soundcloud')){
    seekToSec(0);
    if (curSrc === 'youtube') ytPost('playVideo', []);
    else if (curNode && curNode.tagName === 'AUDIO'){
      var pr = curNode.play();
      if (pr && pr.catch) pr.catch(function(){});
    }
    userPaused = false;
    isPlaying = true; syncTransport();
    return;
  }
  step(-1, false);
};
$('vidToggle').onclick = function(){
  var i = VID_LEVELS.indexOf(vidOpacity);
  vidOpacity = VID_LEVELS[(i + 1) % VID_LEVELS.length];
  try { window.CrateStore.setItem(VID_KEY, String(vidOpacity)); }
  catch(e){}
  applyVidOpacity();
};
applyVidOpacity();
$('srcToggle').onclick = function(){
  var nxt = curTrack && nextSource(curTrack);
  if (nxt) play(curTrack, nxt.platform);
};
$('shuffle').onclick = function(){
  var pool = filtered.filter(function(t){
    var b = bestSource(t); return b && b.playable === 'full';
  });
  if (!pool.length) pool = filtered.filter(playable);
  if (!pool.length){ showNote('Nothing playable.'); return; }
  var pick = pool[Math.floor(Math.random() * pool.length)];
  if (pool.length > 1 && pick === curTrack) pick = pool[(pool.indexOf(pick) + 1) % pool.length];
  play(pick, null, { scroll: true, ctx: 'shuffle' });
};
/* ================= Rekordbox handoff =================
   One clean format across both apps: crate = Genre, Camelot =
   Tonality, BPM, evaluation + ownership + provenance in Comments,
   hot cues as POSITION_MARKs. Locations point at
   Reel Dig/<crate>/Artist - Title.<ext> — drop downloaded files
   there (or relink in Rekordbox); the CSV manifest is the checklist
   of what's still free to grab or to buy. */
function provText(t){
  var parts = [];
  (t.reels || []).forEach(function(r){
    parts.push('Found via ' + (r.author || 'Instagram') +
      (r.url ? ' ' + r.url : ''));
  });
  if (t.syt) parts.push('Found on YouTube via ' +
    (t.syt.channel || 'YouTube') + ' ' + t.syt.url);
  (t.spl || []).forEach(function(x){
    parts.push('Spotify playlist ' + (x.name || '') +
      (x.position ? ' #' + x.position : '') + (x.url ? ' ' + x.url : ''));
  });
  return parts.join(' · ');
}
function fileNameFor(t){
  if (t.dl) return t.dl;
  return (t.a + ' - ' + t.t).replace(/[\/\\:*?"<>|]/g, '') + '.mp3';
}
function filePathFor(t){
  return 'Reel Dig/' + (crateLabel(t) || 'Uncrated') + '/' + fileNameFor(t);
}
function exportName(ext){
  var base = 'reel-dig-' + view + '-' +
    (genreSel ? viewLabel() : 'all-crates') + '-' +
    (lens ? 'by-' + lens : orderMode);
  return base.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') + '.' + ext;
}
function downloadFile(name, text, type){
  var blob = new Blob([text], { type: type });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function(){ URL.revokeObjectURL(url); }, 4000);
}
function xmlEsc(x){
  return esc(x).replace(/'/g, '&apos;');
}
var CUE_COLORS = { intro: [40,226,20], drop: [230,40,40],
                   break: [40,120,230], outro: [230,170,40] };
function rekordboxXml(list){
  var playlistName = 'Reel Dig — ' +
    (view === 'inbox' ? 'Inbox' : 'Crates') + ' · ' + viewLabel() +
    ' · ' + (lens ? 'by ' + lens : orderMode);
  var tracks = list.map(function(t, i){
    var comp = completion(t), cues = cuesOf(t);
    var comments = [
      evalOf(t) ? EVAL_LABEL[evalOf(t)] : 'Unreviewed',
      ownership(t).label,
      comp.long + ': ' + comp.url,
      provText(t),
      cues.length ? 'Cues: ' + cues.map(function(c){
        return fmtTime(c.sec) + ' ' + c.label; }).join(', ') : ''
    ].filter(Boolean).join(' · ');
    var ext = (fileNameFor(t).match(/\.([a-z0-9]+)$/i) || [])[1] || 'mp3';
    var kind = { mp3: 'MP3 File', wav: 'WAV File', flac: 'FLAC File',
                 aiff: 'AIFF File', aif: 'AIFF File', m4a: 'M4A File' }
               [ext.toLowerCase()] || 'MP3 File';
    var loc = 'file://localhost/' + filePathFor(t).split('/')
      .map(encodeURIComponent).join('/');
    var marks = cues.map(function(c, ci){
      var col = CUE_COLORS[c.label] || [200,200,200];
      return '      <POSITION_MARK Name="' + xmlEsc(c.label) +
        '" Type="0" Start="' + c.sec.toFixed(3) + '" Num="' +
        (ci < 8 ? ci : -1) + '" Red="' + col[0] + '" Green="' + col[1] +
        '" Blue="' + col[2] + '"/>';
    }).join('\n');
    return '    <TRACK TrackID="' + (i + 1) + '" Name="' + xmlEsc(t.t) +
      '" Artist="' + xmlEsc(t.a) + '" Album="' +
      xmlEsc(crateLabel(t) || '') + '" Genre="' +
      xmlEsc(crateLabel(t) || '') + '" Kind="' + kind + '"' +
      (t.bpm ? ' AverageBpm="' + Number(t.bpm).toFixed(2) + '"' : '') +
      (t.cam ? ' Tonality="' + xmlEsc(t.cam) + '"' : '') +
      (t.rel ? ' Year="' + esc(String(t.rel).slice(0, 4)) + '"' : '') +
      (t.added ? ' DateAdded="' + esc(t.added) + '"' : '') +
      ' Comments="' + xmlEsc(comments) + '" Location="' + xmlEsc(loc) +
      '">' +
      (t.bpm ? '\n      <TEMPO Inizio="0.000" Bpm="' +
        Number(t.bpm).toFixed(2) + '" Metro="4/4" Battito="1"/>' : '') +
      (marks ? '\n' + marks : '') +
      '\n    </TRACK>';
  }).join('\n');
  var entries = list.map(function(t, i){
    return '        <TRACK Key="' + (i + 1) + '"/>';
  }).join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<DJ_PLAYLISTS Version="1.0.0">\n' +
    '  <PRODUCT Name="Reel Dig" Version="1.0" Company="Reel Dig"/>\n' +
    '  <COLLECTION Entries="' + list.length + '">\n' + tracks +
    '\n  </COLLECTION>\n  <PLAYLISTS>\n' +
    '    <NODE Type="0" Name="ROOT" Count="1">\n' +
    '      <NODE Type="1" Name="' + xmlEsc(playlistName) +
    '" KeyType="0" Entries="' + list.length + '">\n' + entries +
    '\n      </NODE>\n    </NODE>\n  </PLAYLISTS>\n</DJ_PLAYLISTS>\n';
}
function m3u8Text(list){
  return '#EXTM3U\n' + list.map(function(t){
    var tag = [crateLabel(t), t.bpm ? t.bpm + ' BPM' : '', t.cam || '',
               ownership(t).label].filter(Boolean).join(' · ');
    return '#EXTINF:-1,' + t.a + ' - ' + t.t +
      (tag ? ' [' + tag + ']' : '') + '\n' + filePathFor(t);
  }).join('\n') + '\n';
}
function csvCell(x){
  x = String(x == null ? '' : x);
  return /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x;
}
function csvText(list){
  var head = ['position','artist','title','crate','genre','bpm','camelot',
    'key','release','added','evaluation','ownership','download',
    'download_url','provenance','hot_cues','plays','completions',
    'replays','cue_marks','early_skips','seek_skips','file_path'];
  var rows = list.map(function(t, i){
    var comp = completion(t);
    return [i + 1, t.a, t.t, t.sg || '', t.g || '', t.bpm || '',
      t.cam || '', t.key || '', t.rel || '', t.added || '',
      evalOf(t) || 'unreviewed', ownership(t).label, comp.long, comp.url,
      provText(t),
      cuesOf(t).map(function(c){
        return fmtTime(c.sec) + ' ' + c.label; }).join('; '),
      (signalStore[trackId(t)] || {}).plays || 0,
      (signalStore[trackId(t)] || {}).completions || 0,
      (signalStore[trackId(t)] || {}).replays || 0,
      (signalStore[trackId(t)] || {}).cueMarks || 0,
      ((signalStore[trackId(t)] || {}).earlySkips || []).length,
      ((signalStore[trackId(t)] || {}).seekSkips || []).length,
      filePathFor(t)].map(csvCell).join(',');
  });
  return head.join(',') + '\n' + rows.join('\n') + '\n';
}
function renderExportPanel(){
  var list = filtered;
  var owned = list.filter(function(t){
    return ownership(t).k === 'owned'; }).length;
  var free = list.filter(function(t){
    return ownership(t).k === 'free'; }).length;
  var buy = list.filter(function(t){
    return ownership(t).k === 'purchasable'; }).length;
  var missing = list.filter(function(t){
    return ownership(t).k === 'missing'; }).length;
  var keyed = list.filter(function(t){ return t.cam; }).length;
  var bpmed = list.filter(function(t){ return t.bpm; }).length;
  var cueN = list.reduce(function(n, t){ return n + cuesOf(t).length; }, 0);
  $('exportPanel').innerHTML =
    '<p>' + list.length + ' · ' + owned + ' owned · ' + free + ' free · ' +
    buy + ' buy · ' + missing + ' missing · ' + bpmed + ' BPM · ' +
    keyed + ' key · ' + cueN + ' cues</p>' +
    '<div class="exportBtns">' +
    '<button data-export="xml">Rekordbox XML ↓</button>' +
    '<button data-export="m3u8">M3U8 ↓</button>' +
    '<button data-export="csv">CSV ↓</button>' +
    '<button data-export="copy">Copy setlist</button>' +
    '</div>';
  Array.prototype.forEach.call(
    document.querySelectorAll('[data-export]'), function(b){
      b.onclick = function(){
        var kind = b.dataset.export;
        if (!filtered.length){
          showNote('Nothing to export.'); return;
        }
        if (kind === 'xml')
          downloadFile(exportName('xml'), rekordboxXml(filtered),
                       'application/xml');
        else if (kind === 'm3u8')
          downloadFile(exportName('m3u8'), m3u8Text(filtered),
                       'audio/x-mpegurl');
        else if (kind === 'csv')
          downloadFile(exportName('csv'), csvText(filtered), 'text/csv');
        else {
          var text = filtered.map(function(t, i){
            return (i + 1) + '. ' + t.a + ' — ' + t.t +
              (crateLabel(t) ? ' [' + crateLabel(t) + ']' : '') +
              (t.bpm ? ' ' + t.bpm + ' BPM' : '') +
              (t.cam ? ' ' + t.cam : '') +
              ' · ' + ownership(t).label;
          }).join('\n');
          if (navigator.clipboard && navigator.clipboard.writeText)
            navigator.clipboard.writeText(text).then(function(){
              showNote('Copied ' + filtered.length + '.');
            }, function(){ showNote('Copy blocked.'); });
          else showNote('Copy unavailable.');
          return;
        }
        showNote('Exported ' + filtered.length + '.');
      };
    });
}
$('exportBtn').onclick = function(){
  var open = $('exportPanel').hidden;
  $('exportPanel').hidden = !open;
  this.setAttribute('aria-expanded', String(open));
  if (open) renderExportPanel();
};

/* ================= view / order / lens controls ================= */
$('tabInbox').onclick = function(){ setView('inbox'); };
$('tabCrates').onclick = function(){ setView('crates'); };
Array.prototype.forEach.call(
  document.querySelectorAll('#orderSeg button[data-order]'), function(b){
    b.onclick = function(){
      orderMode = b.dataset.order;
      lens = null; lensDir = 1;
      apply();
    };
  });
function setLens(name){
  if (lens === name && (name === 'bpm' || name === 'key')){
    lensDir = -lensDir;
  } else if (lens === name){
    lens = null; lensDir = 1;
  } else {
    lens = name; lensDir = 1;
  }
  apply();
}
Array.prototype.forEach.call(
  document.querySelectorAll('.lens button[data-lens]'), function(b){
    b.onclick = function(){ setLens(b.dataset.lens); };
  });
$('chBpm').onclick = function(){ setLens('bpm'); };
$('chKey').onclick = function(){ setLens('key'); };
$('sort').addEventListener('change', function(){
  var v = this.value;
  if (!v){ lens = null; lensDir = 1; }
  else if (v === 'bpm-asc'){ lens = 'bpm'; lensDir = 1; }
  else if (v === 'bpm-desc'){ lens = 'bpm'; lensDir = -1; }
  else { lens = v; lensDir = 1; }
  apply();
});
/* hot-cue capture */
Array.prototype.forEach.call(
  document.querySelectorAll('#cueRow button[data-cue]'), function(b){
    b.onclick = function(){
      if (!curTrack) return;
      if (curEngine === 'bandcamp' || curEngine === 'audius'){
        showNote('No timestamp.');
        return;
      }
      var at = cueNow();
      addCue(curTrack, b.dataset.cue, at);
      renderCueRow();
      renderMeta(curTrack);
      showNote('⚑ ' + fmtTime(at) + ' ' + b.dataset.cue);
    };
  });
$('resetOrder').onclick = function(){
  delete myOrders[viewKey()];
  persistOrders();
  if (orderMode === 'set') orderMode = 'newest';
  apply();
  showNote('Set order cleared.');
};
$('quar').onclick = function(){
  quarOn = !quarOn;
  this.setAttribute('aria-pressed', String(quarOn));
  this.textContent = quarOn ? 'On' : 'Off';
  renderGenrePicker();
  apply();
};
$('auto').onclick = function(){
  autoOn = !autoOn;
  this.setAttribute('aria-pressed', String(autoOn));
  this.textContent = autoOn ? 'On' : 'Off';
};
$('seek').addEventListener('input', function(){
  seeking = true;
  if (durSec > 0) $('tCur').textContent = fmtTime(this.value / 1000 * durSec);
});
function seekToSec(sec, src){
  if (session && session.track === curTrack && src !== 'cue' &&
      src !== 'pending' && sec - posSec > 8){
    session.forwardSeeks++;
    session.lastSeekAt = Date.now();
  }
  if (durSec > 0) sec = Math.max(0, Math.min(durSec, sec));
  if (curSrc === 'youtube'){
    ytPost('seekTo', [sec, true]);
    if (!userPaused) ytPost('playVideo', []);
  } else if (curSrc === 'soundcloud'){
    scSend('seekTo', sec * 1000);
  } else if (curSrc === 'spotify' && curNode && curNode.contentWindow){
    try {
      curNode.contentWindow.postMessage(
        { command: 'seek', value: sec }, '*');
    } catch(e){}
  } else if (curNode && curNode.tagName === 'AUDIO'){
    try { curNode.currentTime = sec; } catch(e){}
  }
}
$('seek').addEventListener('change', function(){
  seeking = false;
  if (durSec > 0) seekToSec(this.value / 1000 * durSec);
});
$('vol').addEventListener('input', function(){
  userVol = +this.value;
  engineVolume(userVol);
});
['q','src','disc','dl','keyFilter','evalFilter'].forEach(function(id){
  $(id).addEventListener('input', apply);
  $(id).addEventListener('change', apply);
});
document.addEventListener('keydown', function(e){
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === 'Escape' && rowMenuTrack){ closeRowMenu(); return; }
  if (e.key === 'Escape' && detailTrack){ closeDetail(); return; }
  if (connectionsOpen) return;
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')){
    var row = e.target.closest ? e.target.closest('.row') : null;
    if (row && view === 'crates'){
      e.preventDefault();
      var from = +row.dataset.i;
      var to = Math.max(0, Math.min(filtered.length - 1,
        from + (e.key === 'ArrowDown' ? 1 : -1)));
      if (to !== from){
        var next = filtered.slice();
        var moved = next.splice(from, 1)[0];
        next.splice(to, 0, moved);
        commitOrder(next, to);
      }
    }
    return;
  }
  if (e.altKey) return;
  if (e.key === ' ' && e.target === document.body){ e.preventDefault(); togglePlay(); }
  if (e.key === 'n') step(1, false);
  if (e.key === 'p') $('prev').click();
  if (e.key === 'ArrowRight') seekToSec(posSec + 10);
  if (e.key === 'ArrowLeft') seekToSec(posSec - 10);
  if (curTrack && !e.metaKey && !e.ctrlKey){
    if (e.key === 'k') setEval(curTrack, 'keep');
    if (e.key === 'm') setEval(curTrack, 'maybe');
    if (e.key === 'x'){ finalizeSession('remove'); setEval(curTrack, 'skip'); }
    if (e.key === 'r') setEval(curTrack, 'review');
    if (detailTrack) renderDetail();
  }
});
/* ================= connections =================
   Status is read-only here: connecting or syncing happens through
   the owner's agent in chat (secure OAuth / connector flow), never by typing
   a password into this page. */
var CONN_NOTES = {
  muse: 'Ask your agent in chat.',
  instagram: 'Ask your agent in chat.',
  spotify: 'Ask your agent in chat.',
  youtube: 'Ask your agent in chat.',
  soundcloud: 'Ask your agent in chat.',
  bandcamp: 'Ask your agent in chat.',
  beatport: 'Ask your agent in chat.'
};
function setConnections(open){
  if (open === connectionsOpen) return;
  connectionsOpen = open;
  if (open) savedScrollY = wrapEl().scrollTop;
  $('playerView').hidden = open;
  $('connections').hidden = !open;
  $('connBtn').setAttribute('aria-expanded', String(open));
  if (open){
    wrapEl().scrollTop = 0;
    $('connBack').focus({ preventScroll: true });
  } else {
    wrapEl().scrollTop = savedScrollY;
    $('connBtn').focus({ preventScroll: true });
  }
}
$('connBtn').onclick = function(){ setConnections(!connectionsOpen); };
$('connBack').onclick = function(){ setConnections(false); };
function connSrcCount(platform){
  return T.filter(function(t){
    return (t.sources || []).some(function(x){ return x.platform === platform; });
  }).length;
}
$('connMuseMeta').textContent = T.length + ' tracks · ' + D.updated;
$('connIgMeta').textContent =
  T.filter(function(t){ return t.reels && t.reels.length; }).length +
  ' tracks · ' + D.updated;
$('connSpMeta').textContent = connSrcCount('spotify') +
  ' tracks · ' + D.updated;
$('connYtMeta').textContent = connSrcCount('youtube') +
  ' tracks · ' + D.updated;
$('connScMeta').textContent = connSrcCount('soundcloud') + ' tracks';
Array.prototype.forEach.call(document.querySelectorAll('.connAction'),
  function(btn){
    btn.onclick = function(){
      var note = btn.parentNode.querySelector('.connNote');
      var open = note.hidden;
      Array.prototype.forEach.call(
        document.querySelectorAll('.connNote'), function(n){ n.hidden = true; });
      Array.prototype.forEach.call(
        document.querySelectorAll('.connAction'), function(b){
          b.setAttribute('aria-expanded', 'false');
        });
      if (open){
        note.textContent = CONN_NOTES[btn.dataset.ask] || '';
        note.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
      }
    };
  });

$('filterBtn').onclick = function(){
  var open = $('filters').hidden;
  $('filters').hidden = !open;
  this.setAttribute('aria-expanded', String(open));
  this.textContent = open ? 'Filter −' : 'Filter +';
};

renderGenrePicker();
apply();
