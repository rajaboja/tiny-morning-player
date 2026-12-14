import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDuration,
  escapeHtml,
  formatEpisodeLength,
  formatEpisodeDate,
  extractEpisodeSubtitle,
  formatTrackLabel,
  parseDeepLink,
  buildTrackUrl,
  buildListUrl,
  buildSharedListUrl,
  encodeSharedList,
  decodeSharedList,
  makeTrackKey,
  resolveTrackIndexByTime,
  filterTracks,
  createPendingSeek,
  clampSeekTarget,
  evaluateSeekAttempt,
  evaluateSeekProgress,
  SEEK_MAX_ATTEMPTS,
  SEEK_WINDOW_MS,
  resolveInitialTheme,
  getNextTheme,
  getThemeMetaColor,
  buildMixcloudEmbedUrl,
} from '../public/lib.js';

describe('frontend pure helpers (public/lib.js)', () => {
  it('formats durations in m:ss and h:mm:ss', () => {
    assert.equal(formatDuration(0), '0:00');
    assert.equal(formatDuration(-12), '0:00');
    assert.equal(formatDuration(65.9), '1:05');
    assert.equal(formatDuration(3665), '1:01:05');
  });

  it('formats episode lengths', () => {
    assert.equal(formatEpisodeLength(0), '');
    assert.equal(formatEpisodeLength(2700), '45m');
    assert.equal(formatEpisodeLength(7200), '2h 00m');
    assert.equal(formatEpisodeLength(5460), '1h 31m');
  });

  it('formats ISO episode dates cleanly', () => {
    assert.equal(formatEpisodeDate('2026-01-03'), 'Jan 3, 2026');
    assert.equal(formatEpisodeDate('2025-12-27'), 'Dec 27, 2025');
    assert.equal(formatEpisodeDate(''), '');
    assert.equal(formatEpisodeDate('invalid'), '');
  });

  it('extracts unique episode subtitles while stripping show, host, and date boilerplate', () => {
    assert.equal(extractEpisodeSubtitle('December 2 2026 - My Tiny Morning Show - Host Bob Boilen'), '');
    assert.equal(extractEpisodeSubtitle('Occtober 7 2026 - My Tiny Morning Show - Host Bob Boilen'), '');
    assert.equal(extractEpisodeSubtitle('20260826 - My Tiny Morning Show - Host Bob Boilen'), '');
    assert.equal(extractEpisodeSubtitle('20240724 v2 - My Tiny Morning Show - Host Bob Boilen'), '');
    assert.equal(extractEpisodeSubtitle('April 1, 2026 (fixed) - My Tiny Morning Show - Host Bob Boilen'), '');
    assert.equal(extractEpisodeSubtitle('April 23, 2025, My Tiny Morning Show - Host Bob Boilen'), '');
    assert.equal(extractEpisodeSubtitle('My Tiny Morning Show - Jan 10, 2026'), '');
    assert.equal(
      extractEpisodeSubtitle('Musicians Who Left Us Too Soon  - My Tiny Morning Show - Host Bob Boilen'),
      'Musicians Who Left Us Too Soon',
    );
    assert.equal(
      extractEpisodeSubtitle('Christmas with Bob Boilen - My Tiny Morning Show 2025'),
      'Christmas with Bob Boilen',
    );
    assert.equal(
      extractEpisodeSubtitle("Bob Boilen's Favorite ALBUMS of 2023 - on My Tiny Morning Show"),
      "Bob Boilen's Favorite ALBUMS of 2023",
    );
    assert.equal(
      extractEpisodeSubtitle('Epic Songs - April 30, 2025 - My Tiny Morning Show - Bob Boilen host'),
      'Epic Songs',
    );
    assert.equal(
      extractEpisodeSubtitle('September, 4 2024 - My Tiny Morning Show (HIgh School Songs) - Host Bob Boilen'),
      'HIgh School Songs',
    );
  });

  it('formats track labels and escapes HTML', () => {
    assert.equal(formatTrackLabel({ artist: 'Miles', song: 'So What' }), 'Miles — So What');
    assert.equal(formatTrackLabel({ artist: '', song: 'Instrumental' }), 'Instrumental');
    assert.equal(formatTrackLabel({ artist: 'Solo', song: '' }), 'Solo');
    assert.equal(formatTrackLabel({}), 'Track');
    assert.equal(escapeHtml('<script>"&"</script>'), '&lt;script&gt;&quot;&amp;&quot;&lt;/script&gt;');
  });

  it('parses deep link query params', () => {
    assert.deepEqual(parseDeepLink('?ep=my-show&track=3'), {
      ep: 'my-show',
      list: null,
      shared: null,
      trackIndex: 2,
      seconds: null,
    });
    assert.deepEqual(parseDeepLink('?ep= my-show &t=245'), {
      ep: 'my-show',
      list: null,
      shared: null,
      trackIndex: null,
      seconds: 245,
    });
    assert.deepEqual(parseDeepLink('?list=abc123'), {
      ep: null,
      list: 'abc123',
      shared: null,
      trackIndex: null,
      seconds: null,
    });
    assert.deepEqual(parseDeepLink('?shared=eyJuIjoiVGVzdCJ9'), {
      ep: null,
      list: null,
      shared: 'eyJuIjoiVGVzdCJ9',
      trackIndex: null,
      seconds: null,
    });
    assert.deepEqual(parseDeepLink('?ep=my-show&track=0&t=abc'), {
      ep: 'my-show',
      list: null,
      shared: null,
      trackIndex: null,
      seconds: null,
    });
    assert.deepEqual(parseDeepLink(''), {
      ep: null,
      list: null,
      shared: null,
      trackIndex: null,
      seconds: null,
    });
  });

  it('builds canonical episode, track, and list share URLs for root and subpath origins', () => {
    assert.equal(buildTrackUrl('https://player.example.com', 'ep-1'), 'https://player.example.com/?ep=ep-1');
    assert.equal(buildTrackUrl('https://player.example.com', 'ep-1', 0), 'https://player.example.com/?ep=ep-1&track=1');
    assert.equal(buildTrackUrl('https://player.example.com', 'ep-1', 4), 'https://player.example.com/?ep=ep-1&track=5');
    assert.equal(
      buildTrackUrl('https://rajaboja.github.io/tiny-morning-player/', 'ep-1', 2),
      'https://rajaboja.github.io/tiny-morning-player/?ep=ep-1&track=3',
    );
    assert.equal(
      buildTrackUrl('https://rajaboja.github.io/tiny-morning-player/index.html', 'ep-1', 2),
      'https://rajaboja.github.io/tiny-morning-player/?ep=ep-1&track=3',
    );
    assert.equal(buildListUrl('https://player.example.com', 'xyz99'), 'https://player.example.com/?list=xyz99');
    assert.equal(
      buildListUrl('https://rajaboja.github.io/tiny-morning-player/', 'xyz99'),
      'https://rajaboja.github.io/tiny-morning-player/?list=xyz99',
    );
    assert.equal(makeTrackKey('ep-1', 2), 'ep-1:2');
  });

  it('encodes and decodes URL-safe shared lists with UTF-8 names and validation', () => {
    const token = encodeSharedList({
      name: 'Café Morning ☕',
      items: [
        { episodeSlug: 'ep-morning-1', trackIndex: 1 },
        { episodeSlug: 'ep-morning-2', trackIndex: 0 },
        { episodeSlug: 'ep-morning-1', trackIndex: 1 },
      ],
    });
    assert.match(token, /^[A-Za-z0-9_-]+$/);

    const decoded = decodeSharedList(token);
    assert.deepEqual(decoded, {
      name: 'Café Morning ☕',
      refs: [
        { episodeSlug: 'ep-morning-1', trackIndex: 1 },
        { episodeSlug: 'ep-morning-2', trackIndex: 0 },
      ],
    });

    const sharedUrl = buildSharedListUrl('https://rajaboja.github.io/tiny-morning-player/', {
      name: 'Café Morning ☕',
      items: [{ episodeSlug: 'ep-morning-1', trackIndex: 1 }],
    });
    const parsedUrl = new URL(sharedUrl);
    assert.equal(parsedUrl.origin, 'https://rajaboja.github.io');
    assert.equal(parsedUrl.pathname, '/tiny-morning-player/');
    assert.deepEqual(decodeSharedList(parsedUrl.searchParams.get('shared')), {
      name: 'Café Morning ☕',
      refs: [{ episodeSlug: 'ep-morning-1', trackIndex: 1 }],
    });

    assert.equal(decodeSharedList(''), null);
    assert.equal(decodeSharedList('not-valid-base64!!!'), null);
    assert.equal(decodeSharedList(Buffer.from('{"n":""}').toString('base64url')), null);
    assert.equal(decodeSharedList(Buffer.from('{"n":"Bad","t":[["../evil",0]]}').toString('base64url')), null);
    assert.equal(decodeSharedList('a'.repeat(9000)), null);
  });

  it('resolves active track index from playback time and sync offset', () => {
    const tracks = [
      { offsetSeconds: 0 },
      { offsetSeconds: 120 },
      { offsetSeconds: 300 },
    ];
    assert.equal(resolveTrackIndexByTime([], 50), null);
    assert.equal(resolveTrackIndexByTime(tracks, 0), 0);
    assert.equal(resolveTrackIndexByTime(tracks, 119), 0);
    assert.equal(resolveTrackIndexByTime(tracks, 120), 1);
    assert.equal(resolveTrackIndexByTime(tracks, 500), 2);
    assert.equal(resolveTrackIndexByTime(tracks, 115, -10), 1);
    assert.equal(resolveTrackIndexByTime(tracks, 125, 10), 0);
  });

  it('filters tracks across song, artist, and album while preserving original index', () => {
    const tracks = [
      { song: 'Blue in Green', artist: 'Miles Davis', album: 'Kind of Blue' },
      { song: 'Red Clay', artist: 'Freddie Hubbard', album: 'CTI Sessions' },
      { song: 'Green Onions', artist: 'Booker T.', album: '' },
    ];
    assert.equal(filterTracks(tracks, '').length, 3);
    const bySong = filterTracks(tracks, 'green');
    assert.deepEqual(bySong.map((t) => t._idx), [0, 2]);
    const byArtist = filterTracks(tracks, 'HUBBARD');
    assert.deepEqual(byArtist.map((t) => t._idx), [1]);
    const byAlbum = filterTracks(tracks, 'kind of blue');
    assert.deepEqual(byAlbum.map((t) => t._idx), [0]);
  });

  it('ignores synthetic dur=0 ticks, re-seeks after cold-start reset, and confirms once advancing near target', () => {
    const key = '/bob-boilen/ep-1/';
    let pending = createPendingSeek(key, 600);
    assert.equal(pending.target, 600);
    assert.equal(pending.startedAt, null);

    // Initial seek attempt
    let attempt = evaluateSeekAttempt(pending, key, 1000);
    assert.equal(attempt.action, 'seek');
    assert.equal(attempt.target, 600);
    pending = attempt.nextPending;

    // Mixcloud emits synthetic progress(600, 0) before audio loads: must be ignored
    let res = evaluateSeekProgress(pending, key, 600, 0, 1050);
    assert.equal(res.action, 'ignore');
    assert.equal(res.ignorePosition, true);
    assert.equal(res.nextPending, pending);

    // Audio loads 3s later and resets position to 0 with real duration: must re-seek and suppress UI flicker
    res = evaluateSeekProgress(pending, key, 0, 7050, 4050);
    assert.equal(res.action, 'seek');
    assert.equal(res.seekTarget, 600);
    assert.equal(res.ignorePosition, true);
    pending = res.nextPending;

    // Play event arriving 15ms later is debounced by cooldown
    attempt = evaluateSeekAttempt(pending, key, 4065, 7050);
    assert.equal(attempt.action, 'wait');
    pending = attempt.nextPending;

    // Optimistic tick at 600 does not immediately clear pendingSeek
    res = evaluateSeekProgress(pending, key, 600, 7050, 4100);
    assert.equal(res.action, 'wait');
    assert.notEqual(res.nextPending, null);
    pending = res.nextPending;

    // Transient reset to 0 within cooldown resets nearTarget tracking without spamming seek
    res = evaluateSeekProgress(pending, key, 0, 7050, 4600);
    assert.equal(res.action, 'wait');
    assert.equal(res.ignorePosition, true);
    assert.equal(res.nextPending.nearTargetPos, null);
    pending = res.nextPending;

    // Seek settles at 600, then advances to 601: confirmed and cleared
    res = evaluateSeekProgress(pending, key, 600, 7050, 4650);
    assert.equal(res.action, 'wait');
    pending = res.nextPending;

    res = evaluateSeekProgress(pending, key, 601, 7050, 5650);
    assert.equal(res.action, 'confirmed');
    assert.equal(res.nextPending, null);
    assert.equal(res.ignorePosition, false);
  });

  it('clamps seek target to audio duration and stops retrying after max attempts or window expiry', () => {
    const key = '/bob-boilen/ep-1/';
    assert.equal(createPendingSeek(key, 0), null);
    assert.equal(clampSeekTarget(7200, 7050), 7048);

    // Passive shared-link pendingSeek starts its window only when playback starts
    let pending = createPendingSeek(key, 7200);
    let res = evaluateSeekProgress(pending, key, 0, 7050, 999999);
    assert.equal(res.action, 'seek');
    assert.equal(res.seekTarget, 7048);
    pending = res.nextPending;

    // Window expiry clears pendingSeek so manual playback is never hijacked forever
    res = evaluateSeekProgress(pending, key, 10, 7050, 999999 + SEEK_WINDOW_MS + 1);
    assert.equal(res.action, 'clear');
    assert.equal(res.nextPending, null);

    // Max attempts cap clears pendingSeek
    pending = createPendingSeek(key, 300);
    let t = 1000;
    for (let i = 0; i < SEEK_MAX_ATTEMPTS; i++) {
      const attempt = evaluateSeekAttempt(pending, key, t, 3600);
      assert.equal(attempt.action, 'seek');
      pending = attempt.nextPending;
      t += 1000;
    }
    const capped = evaluateSeekAttempt(pending, key, t, 3600);
    assert.equal(capped.action, 'clear');
    assert.equal(capped.nextPending, null);
  });

  it('resolves initial theme, toggles between dark and light, and returns theme-color meta', () => {
    assert.equal(resolveInitialTheme('light', false), 'light');
    assert.equal(resolveInitialTheme('dark', true), 'dark');
    assert.equal(resolveInitialTheme(null, true), 'light');
    assert.equal(resolveInitialTheme(null, false), 'dark');
    assert.equal(resolveInitialTheme('invalid', true), 'light');
    assert.equal(resolveInitialTheme('', false), 'dark');

    assert.equal(getNextTheme('dark'), 'light');
    assert.equal(getNextTheme('light'), 'dark');
    assert.equal(getNextTheme('other'), 'dark');

    assert.equal(getThemeMetaColor('dark'), '#1c1a18');
    assert.equal(getThemeMetaColor('light'), '#f3f1ec');
  });

  it('builds Mixcloud embed URL with optional autoplay and light theme', () => {
    assert.equal(
      buildMixcloudEmbedUrl('/bob-boilen/ep-1/', { autoplay: false, theme: 'dark' }),
      'https://player-widget.mixcloud.com/widget/iframe/?hide_cover=1&mini=1&autoplay=0&feed=%2Fbob-boilen%2Fep-1%2F',
    );
    assert.equal(
      buildMixcloudEmbedUrl('/bob-boilen/ep-1/', { autoplay: true, theme: 'light' }),
      'https://player-widget.mixcloud.com/widget/iframe/?hide_cover=1&mini=1&light=1&autoplay=1&feed=%2Fbob-boilen%2Fep-1%2F',
    );
  });
});
