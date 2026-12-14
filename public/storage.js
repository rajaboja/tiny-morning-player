import { makeTrackKey } from './lib.js';

export const FAVORITES_STORAGE_KEY = 'tmp_favorites_v1';
export const LISTS_STORAGE_KEY = 'tmp_lists_v1';

function normalizeTrackItem(item, now) {
  return {
    episodeSlug: String(item?.episodeSlug || '').trim(),
    trackIndex: Math.max(0, Math.floor(Number(item?.trackIndex) || 0)),
    artist: String(item?.artist || '').trim().slice(0, 300),
    song: String(item?.song || '').trim().slice(0, 300),
    album: String(item?.album || '').trim().slice(0, 300),
    time: String(item?.time || '').trim().slice(0, 40),
    offsetSeconds: Math.max(0, Math.floor(Number(item?.offsetSeconds) || 0)),
    artwork: item?.artwork ? String(item.artwork).trim().slice(0, 1000) : null,
    episodeName: String(item?.episodeName || '').trim().slice(0, 300),
    episodeDate: item?.episodeDate ? String(item.episodeDate).trim().slice(0, 32) : null,
    mixcloudKey: String(item?.mixcloudKey || '').trim().slice(0, 300),
    createdAt: Number(item?.createdAt) || now,
  };
}

function generateListId() {
  const bytes = new Uint8Array(6);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function cloneList(list) {
  return {
    id: list.id,
    name: list.name,
    description: list.description || '',
    itemCount: list.items.length,
    items: list.items.map((it) => ({ ...it })),
    createdAt: list.createdAt,
    updatedAt: list.updatedAt,
  };
}

export function createLocalStore(storage = globalThis.localStorage) {
  function readJson(key, fallback) {
    if (!storage) return fallback;
    try {
      const raw = storage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJson(key, value) {
    if (!storage) return;
    try {
      storage.setItem(key, JSON.stringify(value));
    } catch {
      // ignore storage quota/privacy errors
    }
  }

  return {
    listFavorites() {
      return readJson(FAVORITES_STORAGE_KEY, [])
        .map((f) => ({ ...f }))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    },

    addFavorite(item, now = Date.now()) {
      const normalized = normalizeTrackItem({ ...item, createdAt: now }, now);
      const key = makeTrackKey(normalized.episodeSlug, normalized.trackIndex);
      const current = readJson(FAVORITES_STORAGE_KEY, []).filter(
        (f) => makeTrackKey(f.episodeSlug, f.trackIndex) !== key,
      );
      current.unshift(normalized);
      writeJson(FAVORITES_STORAGE_KEY, current);
      return { ...normalized };
    },

    removeFavorite(episodeSlug, trackIndex) {
      const key = makeTrackKey(episodeSlug, trackIndex);
      const current = readJson(FAVORITES_STORAGE_KEY, []);
      const next = current.filter((f) => makeTrackKey(f.episodeSlug, f.trackIndex) !== key);
      if (next.length === current.length) return false;
      writeJson(FAVORITES_STORAGE_KEY, next);
      return true;
    },

    getLists() {
      return readJson(LISTS_STORAGE_KEY, [])
        .map((l) => ({
          id: l.id,
          name: l.name,
          description: l.description || '',
          itemCount: Array.isArray(l.items) ? l.items.length : 0,
          createdAt: l.createdAt || 0,
          updatedAt: l.updatedAt || 0,
        }))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    },

    getList(listId) {
      const lists = readJson(LISTS_STORAGE_KEY, []);
      const found = lists.find((l) => l.id === listId);
      return found ? cloneList({ ...found, items: Array.isArray(found.items) ? found.items : [] }) : null;
    },

    createList(input, now = Date.now()) {
      const name = String(input?.name || '').trim().slice(0, 120);
      if (!name) return null;
      const description = String(input?.description || '').trim().slice(0, 500);
      const seen = new Set();
      const items = [];
      for (const raw of input?.items || []) {
        const normalized = normalizeTrackItem({ ...raw, createdAt: now }, now);
        const key = makeTrackKey(normalized.episodeSlug, normalized.trackIndex);
        if (!normalized.episodeSlug || seen.has(key)) continue;
        seen.add(key);
        items.push(normalized);
      }
      const list = {
        id: generateListId(),
        name,
        description,
        items,
        createdAt: now,
        updatedAt: now,
      };
      const lists = readJson(LISTS_STORAGE_KEY, []);
      lists.unshift(list);
      writeJson(LISTS_STORAGE_KEY, lists);
      return cloneList(list);
    },

    updateList(listId, updates, now = Date.now()) {
      const lists = readJson(LISTS_STORAGE_KEY, []);
      const idx = lists.findIndex((l) => l.id === listId);
      if (idx === -1) return null;
      const existing = lists[idx];
      const nextName = updates?.name !== undefined ? String(updates.name).trim().slice(0, 120) : existing.name;
      if (!nextName) return null;
      const nextDesc = updates?.description !== undefined
        ? String(updates.description).trim().slice(0, 500)
        : (existing.description || '');
      lists[idx] = {
        ...existing,
        name: nextName,
        description: nextDesc,
        items: Array.isArray(existing.items) ? existing.items : [],
        updatedAt: now,
      };
      writeJson(LISTS_STORAGE_KEY, lists);
      return cloneList(lists[idx]);
    },

    deleteList(listId) {
      const lists = readJson(LISTS_STORAGE_KEY, []);
      const next = lists.filter((l) => l.id !== listId);
      if (next.length === lists.length) return false;
      writeJson(LISTS_STORAGE_KEY, next);
      return true;
    },

    addListItem(listId, item, now = Date.now()) {
      const lists = readJson(LISTS_STORAGE_KEY, []);
      const idx = lists.findIndex((l) => l.id === listId);
      if (idx === -1) return null;
      const existing = lists[idx];
      const items = Array.isArray(existing.items) ? [...existing.items] : [];
      const normalized = normalizeTrackItem({ ...item, createdAt: now }, now);
      const key = makeTrackKey(normalized.episodeSlug, normalized.trackIndex);
      if (!items.some((it) => makeTrackKey(it.episodeSlug, it.trackIndex) === key)) {
        items.push(normalized);
      }
      lists[idx] = { ...existing, items, updatedAt: now };
      writeJson(LISTS_STORAGE_KEY, lists);
      return cloneList(lists[idx]);
    },

    removeListItem(listId, episodeSlug, trackIndex, now = Date.now()) {
      const lists = readJson(LISTS_STORAGE_KEY, []);
      const idx = lists.findIndex((l) => l.id === listId);
      if (idx === -1) return null;
      const existing = lists[idx];
      const items = Array.isArray(existing.items) ? existing.items : [];
      const key = makeTrackKey(episodeSlug, trackIndex);
      const nextItems = items.filter((it) => makeTrackKey(it.episodeSlug, it.trackIndex) !== key);
      if (nextItems.length === items.length) return false;
      lists[idx] = { ...existing, items: nextItems, updatedAt: now };
      writeJson(LISTS_STORAGE_KEY, lists);
      return true;
    },
  };
}
