import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@libsql/client';

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS episodes (
    slug TEXT PRIMARY KEY,
    mixcloud_key TEXT NOT NULL,
    mixcloud_url TEXT NOT NULL,
    name TEXT NOT NULL,
    date TEXT,
    audio_length INTEGER NOT NULL DEFAULT 0,
    picture TEXT,
    created_time TEXT,
    spinitron_id TEXT,
    spinitron_url TEXT,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_episodes_date ON episodes(date DESC, created_time DESC)`,
  `CREATE TABLE IF NOT EXISTS episode_tracklists (
    slug TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    spinitron_id TEXT,
    spinitron_url TEXT,
    description TEXT NOT NULL DEFAULT '',
    fetched_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_episode_tracklists_spinitron_id ON episode_tracklists(spinitron_id)`,
  `CREATE TABLE IF NOT EXISTS tracks (
    episode_slug TEXT NOT NULL,
    position INTEGER NOT NULL,
    artist TEXT NOT NULL DEFAULT '',
    song TEXT NOT NULL DEFAULT '',
    album TEXT NOT NULL DEFAULT '',
    isrc TEXT NOT NULL DEFAULT '',
    time TEXT NOT NULL DEFAULT '',
    offset_seconds INTEGER NOT NULL DEFAULT 0,
    artwork TEXT,
    PRIMARY KEY (episode_slug, position)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist)`,
  `CREATE INDEX IF NOT EXISTS idx_tracks_song ON tracks(song)`,
];

export function resolveDbConfig(options = {}) {
  const rawUrl = options.url ?? process.env.TURSO_DATABASE_URL ?? '';
  if (rawUrl) {
    return {
      url: rawUrl,
      authToken: options.authToken ?? process.env.TURSO_AUTH_TOKEN ?? undefined,
    };
  }
  const dbPath = path.resolve(
    options.dbPath ?? process.env.DB_PATH ?? path.join(process.cwd(), 'data', 'tiny-morning-player.db'),
  );
  return {
    url: `file:${dbPath}`,
    authToken: undefined,
  };
}

function mapEpisodeRow(row) {
  return {
    mixcloudKey: row.mixcloud_key,
    mixcloudUrl: row.mixcloud_url,
    name: row.name,
    slug: row.slug,
    date: row.date || null,
    audioLength: Number(row.audio_length) || 0,
    picture: row.picture || null,
    createdTime: row.created_time || null,
    spinitronId: row.spinitron_id || null,
    spinitronUrl: row.spinitron_url || null,
  };
}

function mapTrackRow(row) {
  const track = {
    artist: row.artist || '',
    song: row.song || '',
    album: row.album || '',
    time: row.time || '',
    offsetSeconds: Number(row.offset_seconds) || 0,
    artwork: row.artwork || null,
  };
  if (row.isrc) track.isrc = row.isrc;
  return track;
}

export function createStore(options = {}) {
  const config = resolveDbConfig(options);
  const readOnly = Boolean(options.readOnly);
  const injectedClient = options.client || null;
  let client = null;
  let initPromise = null;

  async function ensureInit() {
    if (!initPromise) {
      initPromise = (async () => {
        if (injectedClient) {
          client = injectedClient;
        } else {
          if (config.url.startsWith('file:') && config.url !== 'file::memory:') {
            const filePath = config.url.slice('file:'.length);
            await fs.mkdir(path.dirname(filePath), { recursive: true });
          }
          client = createClient(config.authToken ? { url: config.url, authToken: config.authToken } : { url: config.url });
        }
        if (!readOnly) {
          await client.execute('PRAGMA foreign_keys = ON').catch(() => {});
          await client.batch(SCHEMA_STATEMENTS, 'write');
        }
      })().catch((err) => {
        initPromise = null;
        throw err;
      });
    }
    await initPromise;
    return client;
  }

  return {
    config,

    async init() {
      await ensureInit();
    },

    async close() {
      if (client) {
        client.close();
        client = null;
        initPromise = null;
      }
    },

    async getEpisodesSyncedAt() {
      const db = await ensureInit();
      const res = await db.execute({
        sql: `SELECT value FROM meta WHERE key = 'episodes_last_synced_at'`,
        args: [],
      });
      return res.rows.length ? Number(res.rows[0].value) || 0 : 0;
    },

    async getEpisodes() {
      const db = await ensureInit();
      const res = await db.execute(`
        SELECT slug, mixcloud_key, mixcloud_url, name, date, audio_length,
               picture, created_time, spinitron_id, spinitron_url
        FROM episodes
        ORDER BY COALESCE(date, '') DESC, COALESCE(created_time, '') DESC, slug ASC
      `);
      return res.rows.map(mapEpisodeRow);
    },

    async saveEpisodes(episodes, syncedAt = Date.now()) {
      const db = await ensureInit();
      const statements = [];
      for (const ep of episodes) {
        if (!ep?.slug) continue;
        statements.push({
          sql: `
            INSERT INTO episodes (
              slug, mixcloud_key, mixcloud_url, name, date, audio_length,
              picture, created_time, spinitron_id, spinitron_url, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET
              mixcloud_key = excluded.mixcloud_key,
              mixcloud_url = excluded.mixcloud_url,
              name = excluded.name,
              date = COALESCE(excluded.date, episodes.date),
              audio_length = CASE WHEN excluded.audio_length > 0 THEN excluded.audio_length ELSE episodes.audio_length END,
              picture = COALESCE(excluded.picture, episodes.picture),
              created_time = COALESCE(excluded.created_time, episodes.created_time),
              spinitron_id = COALESCE(excluded.spinitron_id, episodes.spinitron_id),
              spinitron_url = COALESCE(excluded.spinitron_url, episodes.spinitron_url),
              updated_at = excluded.updated_at
          `,
          args: [
            ep.slug,
            ep.mixcloudKey || '',
            ep.mixcloudUrl || '',
            ep.name || '',
            ep.date || null,
            Number(ep.audioLength) || 0,
            ep.picture || null,
            ep.createdTime || null,
            ep.spinitronId || null,
            ep.spinitronUrl || null,
            syncedAt,
          ],
        });
      }
      statements.push({
        sql: `
          INSERT INTO meta (key, value) VALUES ('episodes_last_synced_at', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `,
        args: [String(syncedAt)],
      });
      await db.batch(statements, 'write');
    },

    async getEpisodeTracks(slug) {
      const db = await ensureInit();
      const metaRes = await db.execute({
        sql: `
          SELECT slug, source, spinitron_id, spinitron_url, description, fetched_at
          FROM episode_tracklists
          WHERE slug = ?
        `,
        args: [slug],
      });
      if (!metaRes.rows.length) return null;
      const metaRow = metaRes.rows[0];
      const tracksRes = await db.execute({
        sql: `
          SELECT artist, song, album, isrc, time, offset_seconds, artwork
          FROM tracks
          WHERE episode_slug = ?
          ORDER BY position ASC
        `,
        args: [slug],
      });
      return {
        source: metaRow.source,
        slug: metaRow.slug,
        spinitronId: metaRow.spinitron_id || null,
        spinitronUrl: metaRow.spinitron_url || null,
        description: metaRow.description || '',
        tracks: tracksRes.rows.map(mapTrackRow),
        fetchedAt: Number(metaRow.fetched_at) || 0,
      };
    },

    async getTracklistSyncStates() {
      const db = await ensureInit();
      const res = await db.execute(`
        SELECT
          et.slug,
          et.source,
          et.spinitron_id,
          et.fetched_at,
          COUNT(t.position) AS track_count
        FROM episode_tracklists et
        LEFT JOIN tracks t ON t.episode_slug = et.slug
        GROUP BY et.slug, et.source, et.spinitron_id, et.fetched_at
      `);
      const states = new Map();
      for (const row of res.rows) {
        states.set(row.slug, {
          slug: row.slug,
          source: row.source,
          spinitronId: row.spinitron_id || null,
          trackCount: Number(row.track_count) || 0,
          fetchedAt: Number(row.fetched_at) || 0,
        });
      }
      return states;
    },

    async saveEpisodeTracks(slug, payload, fetchedAt = Date.now()) {
      const db = await ensureInit();
      const incomingTracks = Array.isArray(payload.tracks) ? payload.tracks : [];
      const existing = await this.getEpisodeTracks(slug);

      // Never wipe a non-empty archived tracklist with an empty upstream response.
      const keepExistingTracks = existing && existing.tracks.length > 0 && incomingTracks.length === 0;
      const statements = [
        {
          sql: `
            INSERT INTO episode_tracklists (
              slug, source, spinitron_id, spinitron_url, description, fetched_at
            ) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET
              source = CASE WHEN ? THEN episode_tracklists.source ELSE excluded.source END,
              spinitron_id = COALESCE(excluded.spinitron_id, episode_tracklists.spinitron_id),
              spinitron_url = COALESCE(excluded.spinitron_url, episode_tracklists.spinitron_url),
              description = CASE WHEN excluded.description != '' THEN excluded.description ELSE episode_tracklists.description END,
              fetched_at = excluded.fetched_at
          `,
          args: [
            slug,
            payload.source || 'spinitron',
            payload.spinitronId || null,
            payload.spinitronUrl || null,
            payload.description || '',
            fetchedAt,
            keepExistingTracks ? 1 : 0,
          ],
        },
      ];

      if (!keepExistingTracks) {
        statements.push({
          sql: `DELETE FROM tracks WHERE episode_slug = ?`,
          args: [slug],
        });
        for (let i = 0; i < incomingTracks.length; i++) {
          const t = incomingTracks[i];
          statements.push({
            sql: `
              INSERT INTO tracks (
                episode_slug, position, artist, song, album, isrc, time, offset_seconds, artwork
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `,
            args: [
              slug,
              i,
              t.artist || '',
              t.song || '',
              t.album || '',
              t.isrc || '',
              t.time || '',
              Math.max(0, Number(t.offsetSeconds) || 0),
              t.artwork || null,
            ],
          });
        }
      }

      await db.batch(statements, 'write');
    },
  };
}
