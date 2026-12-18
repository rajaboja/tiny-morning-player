import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore, resolveDbConfig } from '../lib/db.js';

describe('db config resolution', () => {
  it('prefers explicit url, falls back to local file path', () => {
    assert.deepEqual(
      resolveDbConfig({ url: 'libsql://demo.turso.io', authToken: 'tok' }),
      { url: 'libsql://demo.turso.io', authToken: 'tok' },
    );

    const local = resolveDbConfig({ dbPath: '/tmp/custom-player.db' });
    assert.equal(local.url, 'file:/tmp/custom-player.db');
    assert.equal(local.authToken, undefined);
  });
});

describe('SQLite / libSQL store', () => {
  let store;

  beforeEach(async () => {
    store = createStore({ url: ':memory:' });
    await store.init();
  });

  afterEach(async () => {
    await store.close();
  });

  it('archives episodes, preserves older entries and matched Spinitron IDs', async () => {
    await store.saveEpisodes([
      {
        slug: 'ep-old',
        mixcloudKey: '/bob-boilen/ep-old/',
        mixcloudUrl: 'https://www.mixcloud.com/bob-boilen/ep-old/',
        name: 'Old Episode',
        date: '2025-12-01',
        audioLength: 3600,
        picture: 'https://img/old.jpg',
        createdTime: '2025-12-01T15:00:00Z',
        spinitronId: '100',
        spinitronUrl: 'https://spinitron.com/WOWD/pl/100/My-Tiny-Morning-Show',
      },
    ], 1000);

    await store.saveEpisodes([
      {
        slug: 'ep-old',
        mixcloudKey: '/bob-boilen/ep-old/',
        mixcloudUrl: 'https://www.mixcloud.com/bob-boilen/ep-old/',
        name: 'Old Episode (Renamed)',
        date: '2025-12-01',
        audioLength: 3600,
        picture: null,
        createdTime: '2025-12-01T15:00:00Z',
        spinitronId: null,
        spinitronUrl: null,
      },
      {
        slug: 'ep-new',
        mixcloudKey: '/bob-boilen/ep-new/',
        mixcloudUrl: 'https://www.mixcloud.com/bob-boilen/ep-new/',
        name: 'New Episode',
        date: '2026-01-10',
        audioLength: 7200,
        picture: 'https://img/new.jpg',
        createdTime: '2026-01-10T15:00:00Z',
        spinitronId: '200',
        spinitronUrl: 'https://spinitron.com/WOWD/pl/200/My-Tiny-Morning-Show',
      },
    ], 2000);

    assert.equal(await store.getEpisodesSyncedAt(), 2000);
    const episodes = await store.getEpisodes();
    assert.equal(episodes.length, 2);
    assert.equal(episodes[0].slug, 'ep-new');
    assert.equal(episodes[1].slug, 'ep-old');
    assert.equal(episodes[1].name, 'Old Episode (Renamed)');
    assert.equal(episodes[1].spinitronId, '100');
    assert.equal(episodes[1].picture, 'https://img/old.jpg');
  });

  it('archives episode tracks and refuses to wipe non-empty tracks with an empty refresh', async () => {
    assert.equal(await store.getEpisodeTracks('missing'), null);

    await store.saveEpisodeTracks('ep-one', {
      source: 'mixcloud+spinitron',
      spinitronId: '123',
      spinitronUrl: 'https://spinitron.com/WOWD/pl/123/My-Tiny-Morning-Show',
      description: 'Cozy Saturday',
      tracks: [
        { artist: 'Miles', song: 'So What', album: 'Kind of Blue', time: '8:00 AM', offsetSeconds: 0, artwork: 'https://art/1.jpg' },
        { artist: 'Nina', song: 'Feeling Good', album: 'Spell', time: '8:05 AM', offsetSeconds: 300, artwork: null },
      ],
    }, 5000);

    const saved = await store.getEpisodeTracks('ep-one');
    assert.equal(saved.source, 'mixcloud+spinitron');
    assert.equal(saved.description, 'Cozy Saturday');
    assert.equal(saved.fetchedAt, 5000);
    assert.equal(saved.tracks.length, 2);
    assert.equal(saved.tracks[1].offsetSeconds, 300);

    await store.saveEpisodeTracks('ep-one', {
      source: 'spinitron',
      description: '',
      tracks: [],
    }, 6000);

    const afterEmpty = await store.getEpisodeTracks('ep-one');
    assert.equal(afterEmpty.tracks.length, 2);
    assert.equal(afterEmpty.source, 'mixcloud+spinitron');
    assert.equal(afterEmpty.description, 'Cozy Saturday');
    assert.equal(afterEmpty.fetchedAt, 6000);
  });

  it('summarizes tracklist sync state across populated and empty episodes', async () => {
    assert.equal((await store.getTracklistSyncStates()).size, 0);

    await store.saveEpisodeTracks('ep-one', {
      source: 'mixcloud+spinitron',
      spinitronId: '123',
      spinitronUrl: 'https://spinitron.com/WOWD/pl/123/My-Tiny-Morning-Show',
      description: 'Cozy Saturday',
      tracks: [
        { artist: 'Miles', song: 'So What', album: 'Kind of Blue', time: '8:00 AM', offsetSeconds: 0, artwork: 'https://art/1.jpg' },
        { artist: 'Nina', song: 'Feeling Good', album: 'Spell', time: '8:05 AM', offsetSeconds: 300, artwork: null },
      ],
    }, 5000);

    await store.saveEpisodeTracks('ep-empty', {
      source: 'spinitron',
      spinitronId: null,
      spinitronUrl: null,
      description: '',
      tracks: [],
    }, 5500);

    const states = await store.getTracklistSyncStates();
    assert.equal(states.size, 2);
    assert.deepEqual(states.get('ep-one'), {
      slug: 'ep-one',
      source: 'mixcloud+spinitron',
      spinitronId: '123',
      trackCount: 2,
      fetchedAt: 5000,
    });
    assert.deepEqual(states.get('ep-empty'), {
      slug: 'ep-empty',
      source: 'spinitron',
      spinitronId: null,
      trackCount: 0,
      fetchedAt: 5500,
    });
  });

  it('persists episodes and tracks across store restarts on a local SQLite file', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tmp-tiny-morning-'));
    const dbPath = path.join(tmpDir, 'nested', 'app.db');
    try {
      const s1 = createStore({ dbPath });
      await s1.saveEpisodes([
        {
          slug: 'ep-disk',
          mixcloudKey: '/bob-boilen/ep-disk/',
          mixcloudUrl: 'https://www.mixcloud.com/bob-boilen/ep-disk/',
          name: 'Disk Show',
          date: '2026-01-10',
          audioLength: 3600,
        },
      ], 1000);
      await s1.saveEpisodeTracks('ep-disk', {
        source: 'mixcloud+spinitron',
        description: 'Persisted show',
        tracks: [
          { artist: 'Disk Artist', song: 'Disk Song', album: 'Disk LP', offsetSeconds: 42 },
        ],
      }, 1000);
      await s1.close();

      const s2 = createStore({ dbPath });
      const episodes = await s2.getEpisodes();
      assert.equal(episodes.length, 1);
      assert.equal(episodes[0].slug, 'ep-disk');
      const tracks = await s2.getEpisodeTracks('ep-disk');
      assert.equal(tracks.tracks.length, 1);
      assert.equal(tracks.tracks[0].song, 'Disk Song');
      await s2.close();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports readOnly mode without running write schema DDL', async () => {
    let writeBatches = 0;
    const mockClient = {
      async batch(stmts, mode) {
        if (mode === 'write') {
          writeBatches++;
          throw new Error('BLOCKED: SQL write operations are forbidden');
        }
        return [];
      },
      async execute(sql) {
        if (String(sql).includes('FROM episodes')) {
          return {
            rows: [{
              slug: 'ep-ro',
              mixcloud_key: '/bob-boilen/ep-ro/',
              mixcloud_url: 'https://www.mixcloud.com/bob-boilen/ep-ro/',
              name: 'Read Only Show',
              date: '2026-01-10',
              audio_length: 3600,
              picture: null,
              created_time: null,
              spinitron_id: null,
              spinitron_url: null,
            }],
          };
        }
        return { rows: [] };
      },
      close() {},
    };

    const reader = createStore({ readOnly: true, client: mockClient });
    const episodes = await reader.getEpisodes();
    assert.equal(writeBatches, 0);
    assert.equal(episodes.length, 1);
    assert.equal(episodes[0].slug, 'ep-ro');
    await reader.close();
  });
});
