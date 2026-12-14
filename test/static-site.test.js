import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../lib/db.js';
import {
  HTMX_CDN_URL,
  renderEpisodePartial,
  renderIndexHtml,
  buildStaticSite,
} from '../lib/static-site.js';

const SAMPLE_EPISODES = [
  {
    mixcloudKey: '/bob-boilen/ep-morning-1/',
    mixcloudUrl: 'https://www.mixcloud.com/bob-boilen/ep-morning-1/',
    name: 'My Tiny Morning Show - Jan 10, 2026',
    slug: 'ep-morning-1',
    date: '2026-01-10',
    audioLength: 7200,
    picture: 'https://img.example/ep1.jpg',
    createdTime: '2026-01-10T15:00:00Z',
    spinitronId: '1001',
    spinitronUrl: 'https://spinitron.com/WOWD/pl/1001/Show',
  },
  {
    mixcloudKey: '/bob-boilen/ep-no-tracks/',
    mixcloudUrl: 'https://www.mixcloud.com/bob-boilen/ep-no-tracks/',
    name: 'Special </script> & "Friends" - Dec 27, 2025',
    slug: 'ep-no-tracks',
    date: '2025-12-27',
    audioLength: 5400,
    picture: null,
    createdTime: '2025-12-27T15:00:00Z',
    spinitronId: null,
    spinitronUrl: null,
  },
];

const SAMPLE_TRACKS_1 = {
  source: 'mixcloud+spinitron',
  spinitronId: '1001',
  spinitronUrl: 'https://spinitron.com/WOWD/pl/1001/Show',
  description: 'Cozy <morning> & "tunes" </script>',
  tracks: [
    {
      artist: 'Miles Davis',
      song: 'Blue in Green',
      album: 'Kind of Blue',
      time: '8:00 AM',
      offsetSeconds: 0,
      artwork: null,
    },
    {
      artist: 'Khruangbin',
      song: 'Time (You & I)',
      album: 'Mordechai',
      time: '8:02 AM',
      offsetSeconds: 120,
      artwork: null,
    },
  ],
};

describe('static site & HTMX partial builder (lib/static-site.js)', () => {
  it('renders an episode partial with escaped HTML, track rows, and safe embedded JSON', () => {
    const html = renderEpisodePartial(SAMPLE_EPISODES[0], SAMPLE_TRACKS_1);

    assert.match(html, /id="episode-header"/);
    assert.match(html, /id="ep-title"[^>]*>My Tiny Morning Show - Jan 10, 2026</);
    assert.match(html, /Cozy &lt;morning&gt; &amp; &quot;tunes&quot; &lt;\/script&gt;/);
    assert.match(html, /data-idx="0"/);
    assert.match(html, /data-idx="1"/);
    assert.match(html, /Khruangbin/);
    assert.match(html, /Time \(You &amp; I\)/);
    assert.match(html, /2:00/);
    assert.match(html, /<script type="application\/json" id="episode-data">/);

    // Ensure </script> inside JSON payload is escaped as <\/script>
    const jsonMatch = html.match(/<script type="application\/json" id="episode-data">([\s\S]*?)<\/script>/);
    assert.ok(jsonMatch, 'embedded episode-data JSON script should exist');
    assert.ok(!jsonMatch[1].includes('</script>'), 'raw </script> must not appear inside JSON script');
    const payload = JSON.parse(jsonMatch[1]);
    assert.equal(payload.episode.slug, 'ep-morning-1');
    assert.equal(payload.tracks.length, 2);
    assert.equal(payload.description, 'Cozy <morning> & "tunes" </script>');
  });

  it('renders empty tracklist fallback button for episodes without tracks', () => {
    const html = renderEpisodePartial(SAMPLE_EPISODES[1], { description: '', tracks: [] });
    assert.match(html, /id="play-full-ep"/);
    assert.match(html, /No tracklist available for 2025-12-27/);
    assert.match(html, /id="ep-spinitron-link"[^>]*style="display:none"/);
  });

  it('renders index.html with HTMX CDN script, relative asset links, and hx-get episode buttons', () => {
    const initialPartial = renderEpisodePartial(SAMPLE_EPISODES[0], SAMPLE_TRACKS_1);
    const html = renderIndexHtml(SAMPLE_EPISODES, initialPartial);

    assert.ok(html.includes(HTMX_CDN_URL), 'should load HTMX from CDN');
    assert.match(html, /href="\.\/styles\.css"/);
    assert.match(html, /src="\.\/app\.js"/);
    assert.doesNotMatch(html, /href="\/styles\.css"/);
    assert.doesNotMatch(html, /src="\/app\.js"/);

    // HTMX attributes on sidebar episode buttons
    assert.match(html, /hx-get="\.\/partials\/episodes\/ep-morning-1\.html"/);
    assert.match(html, /hx-get="\.\/partials\/episodes\/ep-no-tracks\.html"/);
    assert.match(html, /hx-target="#episode-view"/);
    assert.match(html, /hx-swap="innerHTML"/);
    assert.match(html, /id="episode-count"[^>]*>2</);

    // Persistent player footer stays outside #episode-view
    const epViewClose = html.indexOf('</main>');
    const footerStart = html.indexOf('<footer class="player-bar">');
    assert.ok(epViewClose > 0 && footerStart > epViewClose);
  });

  it('builds complete static site directory from database store', async () => {
    const store = createStore({ url: ':memory:' });
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tmp-static-site-'));
    try {
      await store.saveEpisodes(SAMPLE_EPISODES, 1000);
      await store.saveEpisodeTracks('ep-morning-1', SAMPLE_TRACKS_1, 1000);
      await store.saveEpisodeTracks('ep-no-tracks', { source: 'spinitron', description: '', tracks: [] }, 1000);

      const summary = await buildStaticSite(store, { outDir: tmpDir });
      assert.equal(summary.episodeCount, 2);
      assert.equal(summary.partialCount, 2);
      assert.equal(summary.trackCount, 2);

      // Verify core output files exist
      const expectedFiles = [
        '.nojekyll',
        'index.html',
        'styles.css',
        'app.js',
        'lib.js',
        'storage.js',
        'data/episodes.json',
        'data/tracks/ep-morning-1.json',
        'data/tracks/ep-no-tracks.json',
        'partials/episodes/ep-morning-1.html',
        'partials/episodes/ep-no-tracks.html',
      ];
      for (const rel of expectedFiles) {
        const stat = await fs.stat(path.join(tmpDir, rel));
        assert.ok(stat.isFile(), `expected ${rel} to exist`);
      }

      const episodesJson = JSON.parse(await fs.readFile(path.join(tmpDir, 'data/episodes.json'), 'utf8'));
      assert.equal(episodesJson.episodes.length, 2);
      assert.equal(episodesJson.episodes[0].slug, 'ep-morning-1');

      const trackJson = JSON.parse(await fs.readFile(path.join(tmpDir, 'data/tracks/ep-morning-1.json'), 'utf8'));
      assert.equal(trackJson.slug, 'ep-morning-1');
      assert.equal(trackJson.tracks.length, 2);
      assert.equal(trackJson.tracks[1].artist, 'Khruangbin');
    } finally {
      await store.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
