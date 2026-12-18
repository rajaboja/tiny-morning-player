import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearCache,
  decodeHtml,
  parseDateFromText,
  isoDateInTimeZone,
  matchSpinitronEpisode,
  normalizeMatchKey,
  fetchMixcloudEpisodes,
  fetchSpinitronEpisodes,
  fetchEpisodeTracks,
  getEpisodes,
  getTracklist,
  getMixcloudTracklist,
  getEpisodeTracks,
} from '../lib/sources.js';
import { createStore } from '../lib/db.js';

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

describe('sources parsing helpers', () => {
  it('decodes HTML entities and non-breaking spaces', () => {
    assert.equal(decodeHtml('Rock &amp; Roll &quot;Live&quot; &#39;26'), 'Rock & Roll "Live" \'26');
    assert.equal(decodeHtml('A&nbsp;B&#160;C\u202fD&#8212;E'), 'A B C D—E');
    assert.equal(decodeHtml(''), '');
    assert.equal(decodeHtml(null), '');
  });

  it('parses dates from titles, slugs, compact YYYYMMDD, and ISO strings', () => {
    assert.equal(parseDateFromText('My Tiny Morning Show - January 3rd, 2026'), '2026-01-03');
    assert.equal(parseDateFromText('my-tiny-morning-show-sept-14-2025'), '2025-09-14');
    assert.equal(parseDateFromText('Episode 2026-02-28 Special'), '2026-02-28');
    assert.equal(parseDateFromText('20260826 - My Tiny Morning Show - Host Bob Boilen'), '2026-08-26');
    assert.equal(parseDateFromText('20260107 - My Tiny Morning Show'), '2026-01-07');
    assert.equal(parseDateFromText('Occtober 7 2026 - My Tiny Morning Show'), '2026-10-07');
    assert.equal(parseDateFromText('Invalid 20261345 code'), null);
    assert.equal(parseDateFromText('No date here'), null);
    assert.equal(parseDateFromText(''), null);
  });

  it('converts UTC upload timestamps to Eastern local dates and matches Spinitron within ±3 days', () => {
    assert.equal(isoDateInTimeZone('2026-12-17T01:17:10Z'), '2026-12-16');
    assert.equal(isoDateInTimeZone('2026-07-16T00:35:47Z'), '2026-07-15');
    assert.equal(isoDateInTimeZone('2026-12-16T15:00:00Z'), '2026-12-16');
    assert.equal(isoDateInTimeZone('invalid'), null);

    const spByDate = new Map([
      ['2026-12-16', { spinitronId: '23502027', date: '2026-12-16' }],
      ['2026-06-24', { spinitronId: '22000001', date: '2026-06-24' }],
    ]);
    assert.equal(matchSpinitronEpisode('2026-12-16', spByDate)?.spinitronId, '23502027');
    assert.equal(matchSpinitronEpisode('2026-12-17', spByDate)?.spinitronId, '23502027');
    assert.equal(matchSpinitronEpisode('2026-06-27', spByDate)?.spinitronId, '22000001');
    assert.equal(matchSpinitronEpisode('2026-06-28', spByDate), null);

    // Does not steal a Spinitron playlist already assigned to another episode
    const usedIds = new Set(['23502027']);
    assert.equal(matchSpinitronEpisode('2026-12-17', spByDate, { usedIds }), null);
  });

  it('normalizes song match keys', () => {
    assert.equal(normalizeMatchKey("Don't Stop! (2026 Mix)"), 'dontstop2026mix');
    assert.equal(normalizeMatchKey(''), '');
  });
});

describe('sources data fetching and merging', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearCache();
  });

  it('matches Mixcloud episodes to Spinitron playlists by date and respects cache/refresh', async () => {
    let fetchCount = 0;
    globalThis.fetch = async (url) => {
      fetchCount++;
      const s = String(url);
      if (s.includes('api.mixcloud.com') && !s.includes('page=2')) {
        return jsonResponse({
          data: [
            {
              key: '/bob-boilen/ep-jan-10/',
              url: 'https://www.mixcloud.com/bob-boilen/ep-jan-10/',
              name: 'My Tiny Morning Show - Jan 10, 2026',
              slug: 'ep-jan-10',
              audio_length: 7200,
              pictures: { large: 'https://img/jan10.jpg' },
              created_time: '2026-01-10T15:00:00Z',
            },
          ],
          paging: { next: 'https://api.mixcloud.com/bob-boilen/cloudcasts/?page=2' },
        });
      }
      if (s.includes('api.mixcloud.com') && s.includes('page=2')) {
        return jsonResponse({
          data: [
            {
              key: '/bob-boilen/ep-unmatched/',
              url: 'https://www.mixcloud.com/bob-boilen/ep-unmatched/',
              name: 'Bonus Mix',
              slug: 'ep-unmatched',
              audio_length: 3600,
              pictures: { medium: 'https://img/bonus.jpg' },
              created_time: '2026-01-05T15:00:00Z',
            },
          ],
          paging: {},
        });
      }
      if (s.includes('spinitron.com/WOWD/show/')) {
        if (s.includes('page=2')) return htmlResponse('<html><body></body></html>');
        return htmlResponse(`
          <div>
            <a href="/WOWD/pl/21234567/My-Tiny-Morning-Show">Show</a>
            <span>Jan 10th, 2026</span>
          </div>
        `);
      }
      throw new Error(`Unexpected fetch URL: ${s}`);
    };

    const first = await getEpisodes();
    assert.equal(first.length, 2);
    assert.equal(first[0].date, '2026-01-10');
    assert.equal(first[0].spinitronId, '21234567');
    assert.equal(first[0].spinitronUrl, 'https://spinitron.com/WOWD/pl/21234567/My-Tiny-Morning-Show');
    assert.equal(first[1].date, '2026-01-05');
    assert.equal(first[1].spinitronId, null);
    assert.equal(first[1].picture, 'https://img/bonus.jpg');

    const countAfterFirst = fetchCount;
    const cached = await getEpisodes();
    assert.equal(fetchCount, countAfterFirst);
    assert.deepEqual(cached, first);

    await getEpisodes(true);
    assert.ok(fetchCount > countAfterFirst);
  });

  it('scrapes Spinitron album and artwork metadata and skips malformed rows', async () => {
    await assert.rejects(() => getTracklist('not-a-number'), /Invalid playlist ID/);

    const spinitronHtml = `
      <html><body>
        <div class="description">Late &amp; <b>Great</b> Show</div>
        <table>
          <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Artist One&quot;,&quot;s&quot;:&quot;Song One&quot;,&quot;r&quot;:&quot;Album One&quot;,&quot;i&quot;:&quot;ISRC1&quot;}">
            <td class="spin-time">11:35\u202fPM</td>
            <td class="spin-art"><img src="https://art/one.jpg"></td>
          </tr>
          <tr class="spin-item" data-spin="not-valid-json">
            <td class="spin-time">11:40 PM</td>
          </tr>
          <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Artist Two&quot;,&quot;s&quot;:&quot;After Midnight&quot;,&quot;r&quot;:&quot;Album Two&quot;}">
            <td class="spin-time">12:15\u00a0AM</td>
            <td class="spin-art"></td>
          </tr>
        </table>
      </body></html>
    `;

    let hits = 0;
    globalThis.fetch = async () => {
      hits++;
      return htmlResponse(spinitronHtml);
    };

    const result = await getTracklist('987654');
    assert.equal(result.description, 'Late & Great Show');
    assert.equal(result.tracks.length, 2);
    assert.deepEqual(result.tracks[0], {
      artist: 'Artist One',
      song: 'Song One',
      album: 'Album One',
      time: '11:35 PM',
      offsetSeconds: 0,
      artwork: 'https://art/one.jpg',
    });
    assert.deepEqual(result.tracks[1], {
      artist: 'Artist Two',
      song: 'After Midnight',
      album: 'Album Two',
      time: '12:15 AM',
      offsetSeconds: 2400,
      artwork: null,
    });

    await getTracklist('987654');
    assert.equal(hits, 1);
  });

  it('parses Mixcloud GraphQL track sections and validates slug', async () => {
    await assert.rejects(() => getMixcloudTracklist('bad slug!'), /Invalid Mixcloud slug/);

    globalThis.fetch = async () => jsonResponse({
      data: {
        cloudcastLookup: {
          name: 'Show',
          description: '  Morning vibes  ',
          audioLength: 3600,
          sections: [
            { __typename: 'ChapterSection', chapter: 'Intro' },
            { __typename: 'TrackSection', startSeconds: -5, artistName: 'A1', songName: 'S1' },
            { __typename: 'TrackSection', startSeconds: 180, artistName: 'A2', songName: 'S2' },
            { __typename: 'TrackSection', startSeconds: 200, artistName: '', songName: '' },
          ],
        },
      },
    });

    const mc = await getMixcloudTracklist('valid-slug');
    assert.equal(mc.description, 'Morning vibes');
    assert.equal(mc.tracks.length, 2);
    assert.equal(mc.tracks[0].offsetSeconds, 0);
    assert.equal(mc.tracks[1].offsetSeconds, 180);
  });

  it('keeps Mixcloud tracks as primary and enriches only album and artwork from Spinitron', async () => {
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('graphql')) {
        return jsonResponse({
          data: {
            cloudcastLookup: {
              name: 'Show',
              description: 'Mixcloud desc',
              audioLength: 3600,
              sections: [
                { __typename: 'TrackSection', startSeconds: 60, artistName: 'Artist A', songName: 'First Song' },
                { __typename: 'TrackSection', startSeconds: 185, artistName: 'Artist B', songName: 'Second Song!' },
              ],
            },
          },
        });
      }
      return htmlResponse(`
        <table>
          <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Artist A&quot;,&quot;s&quot;:&quot;First Song&quot;,&quot;r&quot;:&quot;First Album&quot;}">
            <td class="spin-time">8:01 AM</td>
            <td class="spin-art"><img src="https://art/a.jpg"></td>
          </tr>
          <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Artist B&quot;,&quot;s&quot;:&quot;Second Song&quot;,&quot;r&quot;:&quot;Second Album&quot;}">
            <td class="spin-time">8:05 AM</td>
            <td class="spin-art"><img src="https://art/b.jpg"></td>
          </tr>
          <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Extra&quot;,&quot;s&quot;:&quot;Spinitron Only Song&quot;,&quot;r&quot;:&quot;Extra LP&quot;}">
            <td class="spin-time">8:10 AM</td>
          </tr>
        </table>
      `);
    };

    const merged = await getEpisodeTracks('ep-merged', '11111');
    assert.equal(merged.source, 'mixcloud+spinitron');
    assert.equal(merged.description, 'Mixcloud desc');
    assert.equal(merged.tracks.length, 2);
    assert.equal(merged.tracks[0].offsetSeconds, 60);
    assert.equal(merged.tracks[0].album, 'First Album');
    assert.equal(merged.tracks[0].artwork, 'https://art/a.jpg');
    assert.equal(merged.tracks[0].time, '');
    assert.equal(merged.tracks[1].offsetSeconds, 185);
    assert.equal(merged.tracks[1].album, 'Second Album');
    assert.equal(merged.tracks[1].artwork, 'https://art/b.jpg');
    assert.equal(merged.tracks[1].time, '');
  });

  it('falls back to Spinitron timestamps when Mixcloud offsets are all zero or tracklist is empty, clamping to audioLength', async () => {
    // Case 1: Mixcloud has tracks, all startSeconds === 0
    globalThis.fetch = async (url) => {
      if (String(url).includes('graphql')) {
        return jsonResponse({
          data: {
            cloudcastLookup: {
              name: 'Show',
              description: 'Zero-ts show',
              audioLength: 600,
              sections: [
                { __typename: 'TrackSection', startSeconds: 0, artistName: 'Yana', songName: 'All Alone' },
                { __typename: 'TrackSection', startSeconds: 0, artistName: 'Gorillaz', songName: 'The Mountain' },
                { __typename: 'TrackSection', startSeconds: 0, artistName: 'Closer', songName: 'Late Encore' },
              ],
            },
          },
        });
      }
      return htmlResponse(`
        <div>8:00 AM – 10:00 AM</div>
        <table>
          <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Yana&quot;,&quot;s&quot;:&quot;All Alone&quot;,&quot;r&quot;:&quot;Live LP&quot;}">
            <td class="spin-time"><a href="?sp=1">8:01\u202fAM</a></td>
          </tr>
          <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Gorillaz&quot;,&quot;s&quot;:&quot;The Mountain (feat. Dennis Hopper)&quot;,&quot;r&quot;:&quot;Mountain LP&quot;}">
            <td class="spin-time"><a href="?sp=2">8:05\u202fAM</a></td>
          </tr>
          <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Closer&quot;,&quot;s&quot;:&quot;Late Encore&quot;,&quot;r&quot;:&quot;Final LP&quot;}">
            <td class="spin-time"><a href="?sp=3">8:15\u202fAM</a></td>
          </tr>
        </table>
      `);
    };

    const recovered = await fetchEpisodeTracks('ep-all-zero', '44444');
    assert.equal(recovered.source, 'mixcloud+spinitron');
    assert.equal(recovered.tracks.length, 3);
    assert.equal(recovered.tracks[0].offsetSeconds, 60);
    assert.equal(recovered.tracks[1].offsetSeconds, 300);
    assert.equal(recovered.tracks[1].album, 'Mountain LP');
    assert.equal(recovered.tracks[2].offsetSeconds, 600); // clamped from 900s to audioLength 600s

    // Case 2: Mixcloud has 0 tracks -> fall back to Spinitron tracks clamped to audioLength
    clearCache();
    globalThis.fetch = async (url) => {
      if (String(url).includes('graphql')) {
        return jsonResponse({
          data: {
            cloudcastLookup: {
              name: 'Empty MC Show',
              description: '',
              audioLength: 6432,
              sections: [],
            },
          },
        });
      }
      return htmlResponse(`
        <div>8:00 AM – 10:00 AM</div>
        <table>
          <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Opener&quot;,&quot;s&quot;:&quot;First&quot;,&quot;r&quot;:&quot;LP1&quot;}">
            <td class="spin-time">8:00 AM</td>
          </tr>
          <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Stones&quot;,&quot;s&quot;:&quot;In The Stars&quot;,&quot;r&quot;:&quot;LP2&quot;}">
            <td class="spin-time">9:53 AM</td>
          </tr>
        </table>
      `);
    };

    const spFallback = await fetchEpisodeTracks('ep-empty-mc', '55555');
    assert.equal(spFallback.source, 'spinitron');
    assert.equal(spFallback.tracks.length, 2);
    assert.equal(spFallback.tracks[0].offsetSeconds, 0);
    assert.equal(spFallback.tracks[1].offsetSeconds, 6432); // clamped from 6780s to audioLength 6432s
  });

  it('uses Mixcloud when Spinitron fails, and throws without falling back to Spinitron when Mixcloud fails', async () => {
    globalThis.fetch = async (url) => {
      if (String(url).includes('graphql')) {
        return jsonResponse({
          data: {
            cloudcastLookup: {
              name: 'Show',
              description: 'MC only',
              audioLength: 1800,
              sections: [
                { __typename: 'TrackSection', startSeconds: 10, artistName: 'Solo', songName: 'Track' },
              ],
            },
          },
        });
      }
      return new Response('down', { status: 503 });
    };

    const mcOnly = await getEpisodeTracks('mc-only', '22222');
    assert.equal(mcOnly.source, 'mixcloud');
    assert.equal(mcOnly.tracks.length, 1);

    clearCache();
    globalThis.fetch = async (url) => {
      if (String(url).includes('graphql')) {
        return new Response('down', { status: 500 });
      }
      return htmlResponse(`
        <table>
          <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Spin Artist&quot;,&quot;s&quot;:&quot;Spin Song&quot;,&quot;r&quot;:&quot;Spin Album&quot;}">
            <td class="spin-time">8:02 AM</td>
          </tr>
        </table>
      `);
    };

    await assert.rejects(
      () => getEpisodeTracks('mc-down', '33333'),
      /Failed to load tracklist from Mixcloud/,
    );
  });
});

describe('sources persistent archive integration', () => {
  const originalFetch = globalThis.fetch;
  let store;

  beforeEach(async () => {
    clearCache();
    store = createStore({ url: ':memory:' });
    await store.init();
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    clearCache();
    await store.close();
  });

  it('hydrates episodes from store on cold start, retains older archived episodes, and falls back on upstream errors', async () => {
    await store.saveEpisodes([
      {
        slug: 'ep-archive-old',
        mixcloudKey: '/bob-boilen/ep-archive-old/',
        mixcloudUrl: 'https://www.mixcloud.com/bob-boilen/ep-archive-old/',
        name: 'My Tiny Morning Show - Jan 1, 2025',
        date: '2025-01-01',
        audioLength: 3600,
        picture: null,
        createdTime: '2025-01-01T15:00:00Z',
        spinitronId: '555',
        spinitronUrl: 'https://spinitron.com/WOWD/pl/555/My-Tiny-Morning-Show',
      },
    ], Date.now());

    let fetchCalls = 0;
    globalThis.fetch = async (url) => {
      fetchCalls++;
      const s = String(url);
      if (s.includes('api.mixcloud.com')) {
        return jsonResponse({
          data: [
            {
              key: '/bob-boilen/ep-fresh/',
              url: 'https://www.mixcloud.com/bob-boilen/ep-fresh/',
              name: 'My Tiny Morning Show - Feb 1, 2026',
              slug: 'ep-fresh',
              audio_length: 7200,
              pictures: { large: 'https://img/fresh.jpg' },
              created_time: '2026-02-01T15:00:00Z',
            },
          ],
          paging: {},
        });
      }
      return htmlResponse('<html><body></body></html>');
    };

    const hydrated = await getEpisodes(false, store);
    assert.equal(fetchCalls, 0);
    assert.equal(hydrated.length, 1);
    assert.equal(hydrated[0].slug, 'ep-archive-old');

    const refreshed = await getEpisodes(true, store);
    assert.ok(fetchCalls > 0);
    assert.equal(refreshed.length, 2);
    assert.deepEqual(refreshed.map((e) => e.slug), ['ep-fresh', 'ep-archive-old']);

    clearCache();
    globalThis.fetch = async () => new Response('down', { status: 503 });
    const fallback = await getEpisodes(true, store);
    assert.equal(fallback.length, 2);
    assert.equal(fallback[0].slug, 'ep-fresh');
  });

  it('archives episode tracklists, serves from store across memory clears, and falls back when upstream is down', async () => {
    let fetchCalls = 0;
    globalThis.fetch = async (url) => {
      fetchCalls++;
      if (String(url).includes('graphql')) {
        return jsonResponse({
          data: {
            cloudcastLookup: {
              name: 'Show',
              description: 'Persisted desc',
              audioLength: 3600,
              sections: [
                { __typename: 'TrackSection', startSeconds: 15, artistName: 'Arc Artist', songName: 'Arc Song' },
              ],
            },
          },
        });
      }
      return new Response('down', { status: 503 });
    };

    const first = await getEpisodeTracks('ep-persisted', null, store);
    assert.equal(first.tracks.length, 1);
    assert.equal(fetchCalls, 1);

    clearCache();
    const fromStore = await getEpisodeTracks('ep-persisted', null, store);
    assert.equal(fetchCalls, 1);
    assert.equal(fromStore.tracks[0].song, 'Arc Song');
    assert.equal(fromStore.fetchedAt, undefined);

    await store.saveEpisodeTracks('ep-persisted', first, 1);
    clearCache();
    globalThis.fetch = async () => new Response('down', { status: 500 });
    const fallback = await getEpisodeTracks('ep-persisted', null, store);
    assert.equal(fallback.tracks.length, 1);
    assert.equal(fallback.tracks[0].song, 'Arc Song');
  });
});

describe('incremental upstream fetchers', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearCache();
  });

  it('stops Mixcloud pagination once a known slug is encountered', async () => {
    const requestedUrls = [];
    globalThis.fetch = async (url) => {
      const s = String(url);
      requestedUrls.push(s);
      if (!s.includes('page=2')) {
        return jsonResponse({
          data: [
            {
              key: '/bob-boilen/ep-new/',
              url: 'https://www.mixcloud.com/bob-boilen/ep-new/',
              name: 'My Tiny Morning Show - Feb 4, 2026',
              slug: 'ep-new',
              audio_length: 7200,
              pictures: { large: 'https://img/new.jpg' },
              created_time: '2026-02-05T15:00:00Z',
            },
            {
              key: '/bob-boilen/ep-known/',
              url: 'https://www.mixcloud.com/bob-boilen/ep-known/',
              name: 'My Tiny Morning Show - Jan 28, 2026',
              slug: 'ep-known',
              audio_length: 7200,
              pictures: { large: 'https://img/known.jpg' },
              created_time: '2026-01-29T15:00:00Z',
            },
          ],
          paging: { next: 'https://api.mixcloud.com/bob-boilen/cloudcasts/?page=2' },
        });
      }
      throw new Error('Should not fetch page 2 when known slug was seen on page 1');
    };

    const items = await fetchMixcloudEpisodes({
      maxPages: 3,
      knownSlugs: new Set(['ep-known']),
    });
    assert.equal(requestedUrls.length, 1);
    assert.deepEqual(items.map((e) => e.slug), ['ep-new', 'ep-known']);
  });

  it('stops Spinitron pagination once stopBeforeDate is reached', async () => {
    const requestedUrls = [];
    globalThis.fetch = async (url) => {
      const s = String(url);
      requestedUrls.push(s);
      if (!s.includes('page=2')) {
        return htmlResponse(`
          <div>
            <a href="/WOWD/pl/3001/My-Tiny-Morning-Show">Show</a><span>Feb 4, 2026</span>
            <a href="/WOWD/pl/3000/My-Tiny-Morning-Show">Show</a><span>Jan 28, 2026</span>
          </div>
        `);
      }
      throw new Error('Should not fetch page 2 once stopBeforeDate is reached');
    };

    const items = await fetchSpinitronEpisodes({
      maxPages: 3,
      stopBeforeDate: '2026-01-28',
    });
    assert.equal(requestedUrls.length, 1);
    assert.equal(items.length, 2);
    assert.equal(items[0].spinitronId, '3001');
  });

  it('fetchEpisodeTracks fetches and merges Mixcloud and Spinitron directly', async () => {
    globalThis.fetch = async (url) => {
      if (String(url).includes('graphql')) {
        return jsonResponse({
          data: {
            cloudcastLookup: {
              name: 'Show',
              description: 'Fresh episode',
              audioLength: 3600,
              sections: [
                { __typename: 'TrackSection', startSeconds: 30, artistName: 'A', songName: 'Song A' },
              ],
            },
          },
        });
      }
      return htmlResponse(`
        <p>8:00 AM - 10:00 AM</p>
        <table>
          <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;A&quot;,&quot;s&quot;:&quot;Song A&quot;,&quot;r&quot;:&quot;Album A&quot;}">
            <td class="spin-time">8:01 AM</td>
            <td class="spin-art"><img src="https://art/a.jpg"></td>
          </tr>
        </table>
      `);
    };

    const merged = await fetchEpisodeTracks('ep-fresh', '55555');
    assert.equal(merged.source, 'mixcloud+spinitron');
    assert.equal(merged.spinitronId, '55555');
    assert.equal(merged.tracks.length, 1);
    assert.equal(merged.tracks[0].album, 'Album A');
  });
});
