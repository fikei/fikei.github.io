# Playback constraints learned on Ian's iPhone (2026-12-24/25)
- Ian does NOT want a visible native embed player. Custom minimal bar only.
- iOS blocks unmuted autoplay in freshly created iframes: embed loads, silent.
- Double-tap does not start Spotify embeds; Spotify preview embed is worst
  source (30s, login, autoplay). Full-length non-Spotify first, always.
- Hidden 1x1 API player (b2217/b2218) never entered playing state on device
  ("Play head not moving"). YouTube requires visible >=200x200 player.
- Ian's chosen design (b2219+): embed as edgy background visual element —
  full-screen, low opacity (~22%, toggle 0/22/45), grayscale/contrast,
  cropped/oversized (~170% with parallax on scroll/pointer, b2221),
  controls=0, pointer-events none, content above. Artwork-crop treatment
  for Spotify/Bandcamp/Audius/SoundCloud; ghost typography fallback.
- Row tap anywhere starts song; triple-dot menu = Full view/Keep/Remove/
  Review/Source (b2220). Plain embeds created synchronously in tap,
  allow="autoplay; encrypted-media", muted-autoplay + unmute postMessage.
- YouTube STILL did not play on device through b2220 despite embeddable IDs
  (oEmbed 40/40 OK). b2221: origin/widgetid params, www-first then
  nocookie, handshake retries, AUTO-PROGRESS chain — each source ~1.2s to
  prove playing or auto-advance to next source, 2 rounds, bar shows attempts.
- b2222: on-device diagnostic log (tap build stamp, Copy log) — no server
  logs exist; sandbox blocks embeds so audible playback is UNVERIFIED.
  Get Ian's copied log before redesigning playback again.
- Verify audible playback on real iOS device early — sandbox cannot.
- Long-term reliable path: owned/free-download audio via native <audio>
  element (real audio session), embeds as discovery/audition tier.
- Library: 582 feed tracks (608 total, 26 quarantined), best-playable
  469 YouTube / 38 Bandcamp / 6 Audius / 1 SoundCloud / 60 Spotify.
