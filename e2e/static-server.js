import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../lib/db.js';
import { buildStaticSite } from '../lib/static-site.js';

const PORT = Number(process.env.PORT) || 3100;
const SUBPATH_PREFIX = '/tiny-morning-player';
const PLACEHOLDER_IMG = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="%23334155"/></svg>';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const EPISODES = [
  {
    mixcloudKey: '/bob-boilen/ep-morning-1/',
    mixcloudUrl: 'https://www.mixcloud.com/bob-boilen/ep-morning-1/',
    name: 'My Tiny Morning Show - Jan 10, 2026',
    slug: 'ep-morning-1',
    date: '2026-01-10',
    audioLength: 7200,
    picture: PLACEHOLDER_IMG,
    createdTime: '2026-01-10T15:00:00Z',
    spinitronId: '1001',
    spinitronUrl: 'https://spinitron.com/WOWD/pl/1001/My-Tiny-Morning-Show',
  },
  {
    mixcloudKey: '/bob-boilen/ep-morning-2/',
    mixcloudUrl: 'https://www.mixcloud.com/bob-boilen/ep-morning-2/',
    name: 'My Tiny Morning Show - Jan 03, 2026',
    slug: 'ep-morning-2',
    date: '2026-01-03',
    audioLength: 3600,
    picture: PLACEHOLDER_IMG,
    createdTime: '2026-01-03T15:00:00Z',
    spinitronId: '1002',
    spinitronUrl: 'https://spinitron.com/WOWD/pl/1002/My-Tiny-Morning-Show',
  },
  {
    mixcloudKey: '/bob-boilen/ep-no-tracks/',
    mixcloudUrl: 'https://www.mixcloud.com/bob-boilen/ep-no-tracks/',
    name: 'My Tiny Morning Show - Dec 27, 2025',
    slug: 'ep-no-tracks',
    date: '2025-12-27',
    audioLength: 5400,
    picture: PLACEHOLDER_IMG,
    createdTime: '2025-12-27T15:00:00Z',
    spinitronId: null,
    spinitronUrl: null,
  },
];

const TRACKS_BY_SLUG = {
  'ep-morning-1': {
    source: 'mixcloud+spinitron',
    slug: 'ep-morning-1',
    spinitronId: '1001',
    spinitronUrl: 'https://spinitron.com/WOWD/pl/1001/My-Tiny-Morning-Show',
    description: 'Fresh morning tunes for Saturday.',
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
        song: 'Time (You and I)',
        album: 'Mordechai',
        time: '8:02 AM',
        offsetSeconds: 120,
        artwork: null,
      },
      {
        artist: 'Nina Simone',
        song: 'Feeling Good',
        album: 'I Put a Spell on You',
        time: '8:05 AM',
        offsetSeconds: 300,
        artwork: null,
      },
    ],
  },
  'ep-morning-2': {
    source: 'mixcloud+spinitron',
    slug: 'ep-morning-2',
    spinitronId: '1002',
    spinitronUrl: 'https://spinitron.com/WOWD/pl/1002/My-Tiny-Morning-Show',
    description: 'New Year weekend edition.',
    tracks: [
      {
        artist: 'Bill Evans',
        song: 'Peace Piece',
        album: 'Everybody Digs Bill Evans',
        time: '8:00 AM',
        offsetSeconds: 0,
        artwork: null,
      },
      {
        artist: 'Stereolab',
        song: 'French Disko',
        album: 'Switched On',
        time: '8:04 AM',
        offsetSeconds: 240,
        artwork: null,
      },
    ],
  },
  'ep-no-tracks': {
    source: 'spinitron',
    slug: 'ep-no-tracks',
    spinitronId: null,
    spinitronUrl: null,
    description: 'Archive episode without tracklist.',
    tracks: [],
  },
};

async function main() {
  const store = createStore({ url: ':memory:' });
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tmp-e2e-static-'));
  await store.saveEpisodes(EPISODES, 1000);
  for (const [slug, data] of Object.entries(TRACKS_BY_SLUG)) {
    await store.saveEpisodeTracks(slug, data, 1000);
  }
  await buildStaticSite(store, { outDir });
  await store.close();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let { pathname } = url;

    if (req.method === 'GET' && pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method !== 'GET') {
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }

    if (pathname === SUBPATH_PREFIX) {
      res.writeHead(301, { Location: `${SUBPATH_PREFIX}/${url.search}` });
      res.end();
      return;
    }
    if (pathname.startsWith(`${SUBPATH_PREFIX}/`)) {
      pathname = pathname.slice(SUBPATH_PREFIX.length);
    }

    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const fullPath = path.resolve(outDir, relPath);
    if (!fullPath.startsWith(outDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    try {
      const content = await fs.readFile(fullPath);
      const ext = path.extname(fullPath);
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end('Not Found');
    }
  });

  const cleanup = () => {
    fs.rm(outDir, { recursive: true, force: true }).catch(() => {});
  };
  process.on('SIGINT', () => { cleanup(); process.exit(0); });
  process.on('SIGTERM', () => { cleanup(); process.exit(0); });

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Static E2E fixture server listening on http://127.0.0.1:${PORT} (dir: ${outDir})`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
