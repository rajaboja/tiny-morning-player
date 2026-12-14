import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalStore, FAVORITES_STORAGE_KEY, LISTS_STORAGE_KEY } from '../public/storage.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

const TRACK_A = {
  episodeSlug: 'ep-morning-1',
  trackIndex: 1,
  artist: 'Khruangbin',
  song: 'Time (You and I)',
  album: 'Mordechai',
  offsetSeconds: 120,
  episodeName: 'My Tiny Morning Show - Jan 10, 2026',
  episodeDate: '2026-01-10',
  mixcloudKey: '/bob-boilen/ep-morning-1/',
};

const TRACK_B = {
  episodeSlug: 'ep-morning-2',
  trackIndex: 0,
  artist: 'Bill Evans',
  song: 'Peace Piece',
  album: 'Everybody Digs Bill Evans',
  offsetSeconds: 0,
  episodeName: 'My Tiny Morning Show - Jan 03, 2026',
  episodeDate: '2026-01-03',
  mixcloudKey: '/bob-boilen/ep-morning-2/',
};

describe('browser localStorage store (public/storage.js)', () => {
  it('adds, upserts, persists, and removes favorites', () => {
    const backing = createMemoryStorage();
    const store = createLocalStore(backing);

    assert.deepEqual(store.listFavorites(), []);

    const fav1 = store.addFavorite(TRACK_A, 1000);
    assert.equal(fav1.song, 'Time (You and I)');
    const fav2 = store.addFavorite(TRACK_B, 2000);
    assert.equal(fav2.song, 'Peace Piece');

    // Upsert existing key updates timestamp and avoids duplicates
    store.addFavorite({ ...TRACK_A, album: 'Mordechai (Remastered)' }, 3000);
    const reloaded = createLocalStore(backing);
    const favs = reloaded.listFavorites();
    assert.equal(favs.length, 2);
    assert.equal(favs[0].episodeSlug, 'ep-morning-1');
    assert.equal(favs[0].album, 'Mordechai (Remastered)');
    assert.equal(favs[1].episodeSlug, 'ep-morning-2');

    assert.equal(reloaded.removeFavorite('ep-morning-1', 1), true);
    assert.equal(reloaded.removeFavorite('ep-morning-1', 1), false);
    assert.equal(reloaded.listFavorites().length, 1);
  });

  it('creates, renames, populates, deduplicates, persists, and deletes custom lists', () => {
    const backing = createMemoryStorage();
    const store = createLocalStore(backing);

    const list = store.createList({ name: 'Morning Coffee' }, 1000);
    assert.match(list.id, /^[a-z0-9_-]{4,64}$/i);
    assert.equal(list.name, 'Morning Coffee');
    assert.equal(list.itemCount, 0);
    assert.deepEqual(list.items, []);

    const afterA = store.addListItem(list.id, TRACK_A, 1100);
    assert.equal(afterA.itemCount, 1);
    const afterDup = store.addListItem(list.id, TRACK_A, 1200);
    assert.equal(afterDup.itemCount, 1);
    const afterB = store.addListItem(list.id, TRACK_B, 1300);
    assert.equal(afterB.itemCount, 2);

    const renamed = store.updateList(list.id, { name: 'Sunday Coffee' }, 1400);
    assert.equal(renamed.name, 'Sunday Coffee');

    // Verify persistence across new store instance
    const reloaded = createLocalStore(backing);
    const summaries = reloaded.getLists();
    assert.equal(summaries.length, 1);
    assert.equal(summaries[0].name, 'Sunday Coffee');
    assert.equal(summaries[0].itemCount, 2);

    assert.equal(reloaded.removeListItem(list.id, 'ep-morning-1', 1, 1500), true);
    assert.equal(reloaded.removeListItem('missing-id', 'ep-morning-1', 1), null);
    assert.equal(reloaded.getList(list.id).items.length, 1);

    assert.equal(reloaded.deleteList(list.id), true);
    assert.equal(reloaded.deleteList(list.id), false);
    assert.equal(reloaded.getList(list.id), null);
  });

  it('supports creating a list pre-populated with deduplicated items', () => {
    const store = createLocalStore(createMemoryStorage());
    const list = store.createList({
      name: 'Imported Shared List',
      items: [TRACK_A, TRACK_B, TRACK_A],
    }, 5000);
    assert.equal(list.itemCount, 2);
    assert.deepEqual(
      list.items.map((it) => `${it.episodeSlug}:${it.trackIndex}`),
      ['ep-morning-1:1', 'ep-morning-2:0'],
    );
  });

  it('recovers cleanly from corrupt JSON or unavailable storage', () => {
    const corrupt = createMemoryStorage({
      [FAVORITES_STORAGE_KEY]: '{not valid json',
      [LISTS_STORAGE_KEY]: 'null',
    });
    const store = createLocalStore(corrupt);
    assert.deepEqual(store.listFavorites(), []);
    assert.deepEqual(store.getLists(), []);

    const throwing = {
      getItem() { throw new Error('blocked'); },
      setItem() { throw new Error('quota'); },
    };
    const safeStore = createLocalStore(throwing);
    assert.deepEqual(safeStore.listFavorites(), []);
    assert.ok(safeStore.createList({ name: 'Fallback' }));
  });
});
