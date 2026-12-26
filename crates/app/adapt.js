// Crate: between the feed (crates-feed/v1, long names) and the track shape
// the app's screens were built on in the prototype (short names).
// fromFeed() is used on every load. toFeed() turns a prototype track into a
// feed track, for bringing a prototype library across; it never invents
// provenance.

const datePart = (s) => (s ? String(s).slice(0, 10) : null);

const MAJOR = { B: 1, 'F#': 2, Gb: 2, Db: 3, 'C#': 3, Ab: 4, 'G#': 4, Eb: 5, 'D#': 5, Bb: 6, 'A#': 6, F: 7, C: 8, G: 9, D: 10, A: 11, E: 12 };
const MINOR = { Ab: 1, 'G#': 1, Eb: 2, 'D#': 2, Bb: 3, 'A#': 3, F: 4, C: 5, G: 6, D: 7, A: 8, E: 9, B: 10, 'F#': 11, Gb: 11, Db: 12, 'C#': 12 };

/**
 * A key as the prototype held it ("8A", "F Maj", "B Min", "C# (3B)", "Am")
 * -> Camelot, or null when it cannot be read. Never a guess.
 */
export function toCamelot(key) {
  if (!key) return null;
  const k = String(key).trim();
  const cam = k.match(/\b(1[0-2]|[1-9])\s?([ABab])\b/);
  if (cam) return cam[1] + cam[2].toUpperCase();
  const m = k.match(/^([A-Ga-g])\s?([#♯b♭]?)\s*(maj(?:or)?|min(?:or)?|m)?$/i);
  if (!m) return null;
  const note = m[1].toUpperCase() + (m[2] ? (/[#♯]/.test(m[2]) ? '#' : 'b') : '');
  const minor = !!m[3] && !/^maj/i.test(m[3]);
  const n = (minor ? MINOR : MAJOR)[note];
  return n ? n + (minor ? 'A' : 'B') : null;
}

function sourceFromFeed(x) {
  return {
    platform: x.platform,
    url: x.url ?? null,
    id: x.id ?? null,
    playable: x.playable ?? null,
    buy: !!x.buy,
    download: !!x.download,
    free: !!x.free,
    quality: x.quality ?? null,
    stream_url: x.stream_url ?? null,
    embed_url: x.embed_url ?? null,
    duration: x.duration ?? null,
    note: x.note ?? null,
  };
}

/** One crates-feed/v1 track -> the app's track. */
export function fromFeed(f) {
  const sources = (f.sources || []).map(sourceFromFeed);
  const discovered = (f.provenance && f.provenance.discovered) || [];
  const first = (platform) => sources.find((s) => s.platform === platform && s.id);
  const best = f.best_playable || sources.find((s) => s.playable) || sources[0] || null;
  const dl = f.best_download || null;
  const own = (f.ownership && f.ownership.status) || 'missing';

  const reels = discovered
    .filter((d) => d.kind === 'instagram_reel' || d.kind === 'instagram_post')
    .map((d) => ({ author: d.profile || null, url: d.url || null }));
  const video = discovered.find((d) => d.kind === 'youtube_video');
  const playlists = discovered
    .filter((d) => d.kind === 'spotify_playlist')
    .map((d) => ({ name: d.playlist || null, url: d.url || null, position: d.position ?? null }));
  const placed = playlists.filter((p) => p.url || p.position != null);
  const nameOnly = playlists.filter((p) => !p.url && p.position == null);
  const others = discovered.filter((d) =>
    !['instagram_reel', 'instagram_post', 'youtube_video', 'spotify_playlist'].includes(d.kind));

  const t = {
    id: f.id,
    a: f.artist,
    t: f.title,
    version: f.version ?? null,
    g: f.genre ?? null,
    sg: f.crate ?? null,
    q: !!f.quarantined,
    bpm: f.bpm ?? null,
    key: f.key ?? f.key_camelot ?? null,
    cam: f.key_camelot ?? null,
    rel: f.release_date ?? null,
    added: datePart(f.added_at),
    p: best ? best.platform : 'not_found',
    tu: best ? best.url || null : null,
    sp: (first('spotify') || {}).id || null,
    yt: (first('youtube') || {}).id || null,
    sources,
    links: [],
    buy: dl ? [{
      label: dl.label || (dl.kind === 'free' ? 'Free download' : 'Buy'),
      url: dl.url,
      quality: dl.quality || null,
    }] : [],
    acq: own === 'free' ? 'free download' : own === 'purchasable' ? 'purchasable' : 'none found',
    price: dl ? dl.price ?? null : null,
    dl: own === 'owned' ? ((f.ownership && f.ownership.file) || true) : null,
    reels,
    why: (f.provenance && f.provenance.context) || '',
    pl: ((nameOnly[nameOnly.length - 1] || playlists[0] || {}).name) || null,
    senders: others,
  };
  if (video) t.syt = { channel: video.channel || null, url: video.url || null, dv: video.note || null };
  if (placed.length) t.spl = placed;
  return t;
}

/** A row of crates_tracks -> the app's track. */
export function fromRow(row) {
  return fromFeed({ ...row.data, id: row.id });
}

function ownershipOf(p) {
  if (p.dl) return { status: 'owned', file: typeof p.dl === 'string' ? p.dl : null };
  if (/free/.test(p.acq || '')) return { status: 'free' };
  if (p.acq === 'purchasable') return { status: 'purchasable' };
  return { status: 'missing' };
}

/**
 * A prototype track -> crates-feed/v1. Provenance is taken from what the
 * prototype recorded (reels, the video, playlists, then the playlist name);
 * a track with none of them comes back with an empty list and is rejected by
 * the validator, as it should be.
 */
export function toFeed(p) {
  const discovered = [];
  (p.reels || []).forEach((r) => discovered.push({
    kind: 'instagram_reel', url: r.url || null, profile: r.author || null,
  }));
  if (p.syt) discovered.push({
    kind: 'youtube_video', url: p.syt.url || null, channel: p.syt.channel || null, note: p.syt.dv || null,
  });
  (p.spl || []).forEach((x) => discovered.push({
    kind: 'spotify_playlist', url: x.url || null, playlist: x.name || null, position: x.position ?? null,
  }));
  // The playlist the track was filed under, last and by name only.
  if (p.pl) discovered.push({ kind: 'spotify_playlist', playlist: p.pl });

  const sources = (p.sources || []).map((x) => {
    const s = {
      platform: x.platform,
      url: x.url ?? null,
      id: x.id ?? null,
      playable: x.playable === 'full' || x.playable === 'preview' ? x.playable : null,
      buy: !!x.buy,
      download: !!x.download,
    };
    // The prototype marked every Spotify source "full"; in a page it is a
    // 30 second preview (PRODUCT.md, Play & own).
    if (s.platform === 'spotify' && s.playable) s.playable = 'preview';
    if (x.note) s.note = x.note;
    return s;
  });
  const playable = sources.filter((s) => s.playable);
  const best = playable.find((s) => s.playable === 'full') || playable[0] || null;
  const buy = (p.buy || [])[0] || null;

  return {
    id: p.id || (p.a + '|' + p.t),
    artist: p.a,
    title: p.t,
    version: p.version ?? null,
    genre: p.g ?? null,
    crate: p.sg ?? null,
    bpm: p.bpm || null,
    key_camelot: toCamelot(p.cam || p.key),
    // The key as it was written, when it was not already Camelot.
    ...(toCamelot(p.cam || p.key) !== (p.cam || p.key || null) ? { key: p.cam || p.key } : {}),
    release_date: p.rel ? String(p.rel) : null,
    added_at: p.added || null,
    quarantined: !!p.q,
    provenance: { discovered, context: p.why || null },
    sources,
    best_playable: best ? { platform: best.platform, url: best.url, id: best.id, playable: best.playable } : null,
    best_download: buy ? {
      url: buy.url,
      kind: /^free/i.test(buy.label || '') ? 'free' : 'buy',
      label: buy.label || null,
      quality: buy.quality || null,
      price: p.price ?? null,
    } : null,
    ownership: ownershipOf(p),
  };
}
