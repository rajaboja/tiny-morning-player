import {
  formatDuration,
  escapeHtml,
  formatTrackLabel,
  parseDeepLink,
  buildTrackUrl,
  buildSharedListUrl,
  decodeSharedList,
  makeTrackKey,
  resolveTrackIndexByTime,
  filterTracks,
  createPendingSeek,
  evaluateSeekAttempt,
  evaluateSeekProgress,
  THEME_STORAGE_KEY,
  resolveInitialTheme,
  getNextTheme,
  getThemeMetaColor,
  buildMixcloudEmbedUrl,
} from './lib.js';
import { createLocalStore } from './storage.js';

const DEFAULT_TITLE = document.title;
const SHARE_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>';
const CHECK_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
const HEART_OUTLINE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
const HEART_FILLED_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
const LIST_ADD_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
const TRASH_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
const SUN_ICON_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
const MOON_ICON_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

const localStore = createLocalStore();

const state = {
  theme: 'dark',
  view: 'episode',
  sidebarTab: 'episodes',
  episodes: [],
  episodesBySlug: new Map(),
  selectedEpisode: null,
  tracks: [],
  emptyTrackSeekSeconds: 0,
  favorites: [],
  favoriteKeys: new Set(),
  lists: [],
  selectedList: null,
  sharedList: null,
  modalTrack: null,
  renamingList: false,
  filter: '',
  syncOffsetSeconds: 0,
  loadedMixcloudKey: null,
  widget: null,
  widgetInitPromise: null,
  switchingCount: 0,
  playRequestId: 0,
  pendingSeek: null,
  pendingNavigation: null,
  lastPositionSeconds: 0,
  activeTrackIndex: -1,
  activeSavedKey: null,
  sharedTrackIndex: -1,
};

const el = {
  episodeList: document.getElementById('episode-list'),
  episodeCount: document.getElementById('episode-count'),
  favoritesCount: document.getElementById('favorites-count'),
  listsCount: document.getElementById('lists-count'),
  listsPanel: document.getElementById('lists-panel'),
  listsList: document.getElementById('lists-list'),
  createListForm: document.getElementById('create-list-form'),
  newListName: document.getElementById('new-list-name'),
  sidebarTabs: document.querySelectorAll('.sidebar-tab'),
  collectionHeader: document.getElementById('collection-header'),
  collectionTitle: document.getElementById('collection-title'),
  collectionSubtitle: document.getElementById('collection-subtitle'),
  collectionActions: document.getElementById('collection-actions'),
  episodeView: document.getElementById('episode-view'),
  trackSearch: document.getElementById('track-search'),
  themeToggle: document.getElementById('theme-toggle'),
  themeMeta: document.querySelector('meta[name="theme-color"]'),
  playerStatus: document.getElementById('player-status'),
  playerMount: document.getElementById('player-mount'),
  sidebar: document.getElementById('sidebar'),
  drawerBackdrop: document.getElementById('drawer-backdrop'),
  episodesToggle: document.getElementById('episodes-toggle'),
  drawerClose: document.getElementById('drawer-close'),
  listModal: document.getElementById('list-modal'),
  listModalClose: document.getElementById('list-modal-close'),
  listModalTrack: document.getElementById('list-modal-track'),
  listModalOptions: document.getElementById('list-modal-options'),
  modalCreateListForm: document.getElementById('modal-create-list-form'),
  modalNewListName: document.getElementById('modal-new-list-name'),
};

function getEpisodeHeader() {
  return el.episodeView?.querySelector('#episode-header') || null;
}

function getTracklistContainer() {
  return el.episodeView?.querySelector('#tracklist-container') || null;
}

function getSyncValueEl() {
  return el.episodeView?.querySelector('#sync-value') || null;
}

function getSavedTheme() {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}

function applyTheme(theme, { persist = false } = {}) {
  state.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = state.theme;
  if (el.themeMeta) {
    el.themeMeta.setAttribute('content', getThemeMetaColor(state.theme));
  }
  if (el.themeToggle) {
    const nextLabel = state.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    el.themeToggle.innerHTML = state.theme === 'dark' ? SUN_ICON_SVG : MOON_ICON_SVG;
    el.themeToggle.setAttribute('aria-label', nextLabel);
    el.themeToggle.title = nextLabel;
  }
  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, state.theme);
    } catch {
      // ignore storage errors
    }
  }
}

function initTheme() {
  const prefersLightQuery = window.matchMedia?.('(prefers-color-scheme: light)');
  const initial = resolveInitialTheme(getSavedTheme(), Boolean(prefersLightQuery?.matches));
  applyTheme(initial);
  prefersLightQuery?.addEventListener?.('change', (e) => {
    if (!getSavedTheme()) {
      applyTheme(e.matches ? 'light' : 'dark');
    }
  });
  el.themeToggle?.addEventListener('click', () => {
    applyTheme(getNextTheme(state.theme), { persist: true });
  });
}

function setDrawerOpen(open) {
  el.sidebar.classList.toggle('open', open);
  el.drawerBackdrop.classList.toggle('open', open);
  el.episodesToggle.setAttribute('aria-expanded', String(open));
}

function setSidebarTab(tab) {
  state.sidebarTab = tab;
  el.sidebarTabs.forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  const showLists = tab === 'lists';
  el.listsPanel.classList.toggle('hidden', !showLists);
  el.episodeList.classList.toggle('hidden', showLists);
}

function replaceQueryUrl(params) {
  const query = params.toString();
  const nextUrl = query ? `${window.location.pathname}?${query}` : window.location.pathname;
  if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
    window.history.replaceState(null, '', nextUrl);
  }
}

function syncUrl(ep, trackIdx = null) {
  if (!ep) return;
  const params = new URLSearchParams();
  params.set('ep', ep.slug);
  const track = trackIdx !== null && trackIdx >= 0 ? state.tracks[trackIdx] : null;
  if (track) {
    params.set('track', String(trackIdx + 1));
    document.title = `${formatTrackLabel(track)} · My Tiny Morning Show`;
  } else {
    document.title = ep.name ? `${ep.name} · My Tiny Morning Show` : DEFAULT_TITLE;
  }
  replaceQueryUrl(params);
}

function syncListUrl(list) {
  if (!list) return;
  document.title = `${list.name} · My Tiny Morning Show`;
  replaceQueryUrl(new URLSearchParams({ list: list.id }));
}

function buildSavedTrackPayload(ep, track, trackIdx) {
  return {
    episodeSlug: ep.slug,
    trackIndex: trackIdx,
    artist: track.artist || '',
    song: track.song || '',
    album: track.album || '',
    time: '',
    offsetSeconds: Math.max(0, Math.floor(track.offsetSeconds || 0)),
    artwork: track.artwork || null,
    episodeName: ep.name || '',
    episodeDate: ep.date || null,
    mixcloudKey: ep.mixcloudKey || '',
  };
}

function updateCounts() {
  if (state.episodes.length) {
    el.episodeCount.textContent = String(state.episodes.length);
  }
  el.favoritesCount.textContent = String(state.favorites.length);
  el.listsCount.textContent = String(state.lists.length);
}

function updateActiveEpisodeSidebar() {
  updateCounts();
  el.episodeList.querySelectorAll('.episode-item').forEach((btn) => {
    const isActive = state.view === 'episode' && state.selectedEpisode?.slug === btn.dataset.slug;
    btn.classList.toggle('active', isActive);
  });
}

function renderListsSidebar() {
  updateCounts();
  if (!state.lists.length) {
    el.listsList.innerHTML = '<div class="status">No lists yet. Create one above!</div>';
    return;
  }

  el.listsList.innerHTML = state.lists.map((list) => {
    const isActive = state.view === 'list' && state.selectedList?.id === list.id;
    return `
      <button type="button" class="list-item ${isActive ? 'active' : ''}" data-list-id="${escapeHtml(list.id)}">
        <span class="list-item-name">${escapeHtml(list.name)}</span>
        <span class="badge">${list.itemCount}</span>
      </button>
    `;
  }).join('');
}

function renderSyncOffsetDisplay() {
  const syncEl = getSyncValueEl();
  if (!syncEl) return;
  const sign = state.syncOffsetSeconds > 0 ? '+' : '';
  syncEl.textContent = `${sign}${state.syncOffsetSeconds}s`;
}

function renderTracks() {
  const container = getTracklistContainer();
  const ep = state.selectedEpisode;
  if (!container || !ep) return;

  if (!state.tracks.length) {
    container.innerHTML = `
      <div class="status">
        No tracklist available for ${escapeHtml(ep.date || 'this episode')}.
        <br><br>
        <button type="button" id="play-full-ep" class="play-btn" style="width:auto;padding:6px 14px;border-radius:6px;">
          Play full episode on Mixcloud
        </button>
      </div>
    `;
    return;
  }

  const filtered = filterTracks(state.tracks, state.filter);
  if (!filtered.length) {
    container.innerHTML = '<div class="status">No matching tracks.</div>';
    return;
  }

  const rows = filtered.map((t) => {
    const effectiveOffset = Math.max(0, t.offsetSeconds + state.syncOffsetSeconds);
    const isPlaying = state.activeTrackIndex === t._idx;
    const isShared = state.sharedTrackIndex === t._idx && !isPlaying;
    const key = makeTrackKey(ep.slug, t._idx);
    const isFav = state.favoriteKeys.has(key);
    const label = formatTrackLabel(t);
    return `
      <tr class="track-row ${isPlaying ? 'playing' : ''} ${isShared ? 'shared' : ''}" data-idx="${t._idx}">
        <td class="track-play">
          <button type="button" class="play-btn" aria-label="Play ${escapeHtml(t.song)}">&#9654;</button>
        </td>
        <td class="track-offset">
          <div>${formatDuration(effectiveOffset)}</div>
        </td>
        <td class="track-info">
          <div class="track-song">${escapeHtml(t.song)}</div>
          <div class="track-artist">${escapeHtml(t.artist)}</div>
        </td>
        <td class="track-album">${escapeHtml(t.album)}</td>
        <td class="track-share">
          <div class="track-actions-wrap">
            <button type="button" class="fav-btn ${isFav ? 'favorited' : ''}" aria-label="${isFav ? 'Remove from favorites' : 'Add to favorites'}: ${escapeHtml(label)}" aria-pressed="${isFav}" title="${isFav ? 'Remove favorite' : 'Favorite track'}">${isFav ? HEART_FILLED_SVG : HEART_OUTLINE_SVG}</button>
            <button type="button" class="list-add-btn" aria-label="Add ${escapeHtml(label)} to list" title="Add to list">${LIST_ADD_SVG}</button>
            <button type="button" class="share-btn" aria-label="Share ${escapeHtml(label)}" title="Share track link">${SHARE_ICON_SVG}</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <table class="track-table">
      <thead>
        <tr>
          <th></th>
          <th>Time</th>
          <th>Track / Artist</th>
          <th>Album</th>
          <th></th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function hydrateEpisodeTrackRowsInPlace() {
  const container = getTracklistContainer();
  const ep = state.selectedEpisode;
  if (!container || !ep) return;

  if (state.filter.trim() || !container.querySelector('.track-table')) {
    renderTracks();
    return;
  }

  container.querySelectorAll('.track-row').forEach((row) => {
    const idx = Number(row.dataset.idx);
    const track = state.tracks[idx];
    if (!track) return;
    const effectiveOffset = Math.max(0, track.offsetSeconds + state.syncOffsetSeconds);
    const isPlaying = state.activeTrackIndex === idx;
    const isShared = state.sharedTrackIndex === idx && !isPlaying;
    const key = makeTrackKey(ep.slug, idx);
    const isFav = state.favoriteKeys.has(key);
    const label = formatTrackLabel(track);

    row.classList.toggle('playing', isPlaying);
    row.classList.toggle('shared', isShared);

    const offsetDiv = row.querySelector('.track-offset div');
    if (offsetDiv) offsetDiv.textContent = formatDuration(effectiveOffset);

    const favBtn = row.querySelector('.fav-btn');
    if (favBtn) {
      favBtn.classList.toggle('favorited', isFav);
      favBtn.setAttribute('aria-pressed', String(isFav));
      favBtn.setAttribute('aria-label', `${isFav ? 'Remove from favorites' : 'Add to favorites'}: ${label}`);
      favBtn.title = isFav ? 'Remove favorite' : 'Favorite track';
      favBtn.innerHTML = isFav ? HEART_FILLED_SVG : HEART_OUTLINE_SVG;
    }
  });
}

function renderSavedTracksTable(items, mode) {
  const container = getTracklistContainer();
  if (!container) return;

  const filtered = filterTracks(items, state.filter);
  if (!items.length) {
    const emptyMsg = mode === 'favorites'
      ? 'No favorite tracks yet. Click the heart icon on any track to save it.'
      : 'This list is empty. Use the + button on any track to add songs here.';
    container.innerHTML = `<div class="status">${emptyMsg}</div>`;
    return;
  }
  if (!filtered.length) {
    container.innerHTML = '<div class="status">No matching tracks.</div>';
    return;
  }

  const rows = filtered.map((t) => {
    const key = makeTrackKey(t.episodeSlug, t.trackIndex);
    const isFav = state.favoriteKeys.has(key);
    const isPlaying = state.activeSavedKey === key;
    const label = formatTrackLabel(t);
    const epMeta = [t.episodeDate, t.episodeName].filter(Boolean).join(' · ');
    return `
      <tr class="track-row saved-track-row ${isPlaying ? 'playing' : ''}" data-saved-idx="${t._idx}">
        <td class="track-play">
          <button type="button" class="play-btn" aria-label="Play ${escapeHtml(t.song)}">&#9654;</button>
        </td>
        <td class="track-offset">
          <div>${formatDuration(t.offsetSeconds)}</div>
        </td>
        <td class="track-info">
          <div class="track-song">${escapeHtml(t.song)}</div>
          <div class="track-artist">${escapeHtml(t.artist)}</div>
          ${epMeta ? `<div class="track-ep-meta">${escapeHtml(epMeta)}</div>` : ''}
        </td>
        <td class="track-album">${escapeHtml(t.album)}</td>
        <td class="track-share">
          <div class="track-actions-wrap">
            <button type="button" class="fav-btn ${isFav ? 'favorited' : ''}" aria-label="${isFav ? 'Remove from favorites' : 'Add to favorites'}: ${escapeHtml(label)}" aria-pressed="${isFav}" title="${isFav ? 'Remove favorite' : 'Favorite track'}">${isFav ? HEART_FILLED_SVG : HEART_OUTLINE_SVG}</button>
            ${mode === 'list'
              ? `<button type="button" class="remove-item-btn" aria-label="Remove ${escapeHtml(label)} from list" title="Remove from list">${TRASH_SVG}</button>`
              : `<button type="button" class="list-add-btn" aria-label="Add ${escapeHtml(label)} to list" title="Add to list">${LIST_ADD_SVG}</button>`}
            <button type="button" class="share-btn" aria-label="Share ${escapeHtml(label)}" title="Share track link">${SHARE_ICON_SVG}</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <table class="track-table">
      <thead>
        <tr>
          <th></th>
          <th>Time</th>
          <th>Track / Artist</th>
          <th>Album</th>
          <th></th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function renderCollectionHeader() {
  const episodeHeader = getEpisodeHeader();

  if (state.view === 'favorites') {
    episodeHeader?.classList.add('hidden');
    el.collectionHeader.classList.remove('hidden');
    el.collectionTitle.textContent = 'Favorites';
    const n = state.favorites.length;
    el.collectionSubtitle.textContent = `${n} saved ${n === 1 ? 'track' : 'tracks'}`;
    el.collectionActions.innerHTML = '';
    return;
  }

  if (state.view === 'shared-list' && state.sharedList) {
    const list = state.sharedList;
    episodeHeader?.classList.add('hidden');
    el.collectionHeader.classList.remove('hidden');
    const n = list.items.length;
    el.collectionTitle.textContent = list.name;
    el.collectionSubtitle.textContent = `${n} ${n === 1 ? 'track' : 'tracks'} · Shared list`;
    el.collectionActions.innerHTML = `
      <button type="button" id="save-shared-list-btn" class="primary-btn">Save to my lists</button>
      <button type="button" id="share-list-btn" class="secondary-btn">${SHARE_ICON_SVG} Share list</button>
    `;
    return;
  }

  if (state.view === 'list' && state.selectedList) {
    const list = state.selectedList;
    episodeHeader?.classList.add('hidden');
    el.collectionHeader.classList.remove('hidden');
    const n = list.items.length;
    el.collectionSubtitle.textContent = `${n} ${n === 1 ? 'track' : 'tracks'}${list.description ? ` · ${list.description}` : ''}`;

    if (state.renamingList) {
      el.collectionTitle.innerHTML = '';
      el.collectionActions.innerHTML = `
        <form id="rename-list-form" class="create-list-form" style="padding:0;border:0;">
          <input id="rename-list-input" type="text" value="${escapeHtml(list.name)}" maxlength="120" required>
          <button type="submit" class="primary-btn">Save</button>
          <button type="button" id="cancel-rename-btn" class="secondary-btn">Cancel</button>
        </form>
      `;
      document.getElementById('rename-list-input')?.focus();
    } else {
      el.collectionTitle.textContent = list.name;
      el.collectionActions.innerHTML = `
        <button type="button" id="share-list-btn" class="secondary-btn">${SHARE_ICON_SVG} Share list</button>
        <button type="button" id="rename-list-btn" class="secondary-btn">Rename</button>
        <button type="button" id="delete-list-btn" class="danger-btn">Delete</button>
      `;
    }
    return;
  }

  el.collectionHeader.classList.add('hidden');
  episodeHeader?.classList.remove('hidden');
}

function renderCurrentView() {
  updateActiveEpisodeSidebar();
  renderListsSidebar();
  renderCollectionHeader();
  if (state.view === 'favorites') {
    renderSavedTracksTable(state.favorites, 'favorites');
  } else if (state.view === 'list' && state.selectedList) {
    renderSavedTracksTable(state.selectedList.items, 'list');
  } else if (state.view === 'shared-list' && state.sharedList) {
    renderSavedTracksTable(state.sharedList.items, 'shared-list');
  } else {
    renderSyncOffsetDisplay();
    hydrateEpisodeTrackRowsInPlace();
  }
}

function updateActiveTrackFromProgress(positionSeconds) {
  if (state.view !== 'episode' || !state.tracks.length || state.loadedMixcloudKey !== state.selectedEpisode?.mixcloudKey) {
    return;
  }
  const idx = resolveTrackIndexByTime(state.tracks, positionSeconds, state.syncOffsetSeconds) ?? -1;
  if (idx !== state.activeTrackIndex) {
    state.activeTrackIndex = idx;
    state.sharedTrackIndex = -1;
    el.episodeView.querySelectorAll('.track-row').forEach((row) => {
      const rowIdx = Number(row.dataset.idx);
      row.classList.toggle('playing', rowIdx === idx);
      row.classList.remove('shared');
    });
  }
}

function triggerPendingSeek(duration) {
  if (!state.widget || state.switchingCount > 0 || !state.pendingSeek) return;
  const result = evaluateSeekAttempt(state.pendingSeek, state.loadedMixcloudKey, Date.now(), duration);
  state.pendingSeek = result.nextPending;
  if (result.action === 'seek') {
    Promise.resolve(state.widget.seek(result.target)).catch(() => {});
  }
}

function attachWidgetListeners(widget) {
  widget.events?.play?.on(() => {
    if (state.switchingCount > 0 || !state.pendingSeek) return;
    if (state.pendingSeek.nearTargetPos === null) {
      triggerPendingSeek();
    }
  });

  widget.events?.progress?.on((position, duration) => {
    if (state.switchingCount > 0) return;

    const result = evaluateSeekProgress(
      state.pendingSeek,
      state.loadedMixcloudKey,
      position,
      duration,
      Date.now(),
    );
    state.pendingSeek = result.nextPending;

    if (result.action === 'seek') {
      Promise.resolve(widget.seek(result.seekTarget)).catch(() => {});
    }
    if (result.ignorePosition) return;

    state.lastPositionSeconds = position;
    updateActiveTrackFromProgress(position);
  });
}

async function mountWidget(mixcloudKey, autoplay = false) {
  if (!state.widget) {
    const iframe = document.createElement('iframe');
    iframe.allow = 'autoplay; encrypted-media';
    iframe.src = buildMixcloudEmbedUrl(mixcloudKey, { autoplay, theme: state.theme });
    el.playerMount.innerHTML = '';
    el.playerMount.appendChild(iframe);

    state.loadedMixcloudKey = mixcloudKey;
    const widget = window.Mixcloud.PlayerWidget(iframe);
    state.widget = widget;
    state.widgetInitPromise = (async () => {
      try {
        await widget.ready;
        attachWidgetListeners(widget);
      } catch (err) {
        if (state.widget === widget) {
          state.widget = null;
          state.widgetInitPromise = null;
          state.loadedMixcloudKey = null;
        }
        throw err;
      }
    })();

    await state.widgetInitPromise;
    return;
  }

  await state.widgetInitPromise;

  if (state.loadedMixcloudKey !== mixcloudKey) {
    state.loadedMixcloudKey = mixcloudKey;
    state.lastPositionSeconds = 0;
    state.switchingCount += 1;
    try {
      await state.widget.load(mixcloudKey, autoplay);
    } finally {
      state.switchingCount = Math.max(0, state.switchingCount - 1);
    }
  }
}

async function ensureWidgetForEpisode(mixcloudKey, seekSeconds) {
  const reqId = ++state.playRequestId;
  const target = Math.max(0, Math.floor(seekSeconds));
  const episodeChanged = !state.widget || state.loadedMixcloudKey !== mixcloudKey;
  state.pendingSeek = null;

  await mountWidget(mixcloudKey, true);
  if (reqId !== state.playRequestId) return;

  state.pendingSeek = target > 0 ? createPendingSeek(mixcloudKey, target) : null;

  await state.widget.play();
  if (reqId !== state.playRequestId) return;

  if (target > 0) {
    triggerPendingSeek();
  } else if (!episodeChanged && state.lastPositionSeconds > 3) {
    Promise.resolve(state.widget.seek(0)).catch(() => {});
  }
}

async function playTrack(trackIdx) {
  const track = state.tracks[trackIdx];
  const ep = state.selectedEpisode;
  if (!track || !ep) return;

  const targetSeconds = Math.max(0, track.offsetSeconds + state.syncOffsetSeconds);
  state.activeTrackIndex = trackIdx;
  state.activeSavedKey = makeTrackKey(ep.slug, trackIdx);
  state.sharedTrackIndex = -1;
  syncUrl(ep, trackIdx);
  hydrateEpisodeTrackRowsInPlace();

  el.playerStatus.textContent = `Playing: ${formatTrackLabel(track)} (jumping to ${formatDuration(targetSeconds)})`;
  try {
    await ensureWidgetForEpisode(ep.mixcloudKey, targetSeconds);
  } catch (err) {
    console.error(err);
    el.playerStatus.textContent = `Loaded episode. If Mixcloud did not auto-seek, scrub to ${formatDuration(targetSeconds)}.`;
  }
}

async function playSavedTrack(item) {
  if (!item) return;
  const ep = state.episodesBySlug.get(item.episodeSlug);
  const mixcloudKey = item.mixcloudKey || ep?.mixcloudKey;
  if (!mixcloudKey) {
    el.playerStatus.textContent = 'Episode audio link is unavailable for this track.';
    return;
  }

  const targetSeconds = Math.max(0, Math.floor(item.offsetSeconds || 0));
  state.activeSavedKey = makeTrackKey(item.episodeSlug, item.trackIndex);
  renderCurrentView();

  el.playerStatus.textContent = `Playing: ${formatTrackLabel(item)} (jumping to ${formatDuration(targetSeconds)})`;
  try {
    await ensureWidgetForEpisode(mixcloudKey, targetSeconds);
  } catch (err) {
    console.error(err);
    el.playerStatus.textContent = `Loaded episode. If Mixcloud did not auto-seek, scrub to ${formatDuration(targetSeconds)}.`;
  }
}

function showSharedTrackPrompt(trackIdx) {
  const track = state.tracks[trackIdx];
  const ep = state.selectedEpisode;
  if (!track || !ep) return;

  const targetSeconds = Math.max(0, track.offsetSeconds + state.syncOffsetSeconds);
  state.sharedTrackIndex = trackIdx;
  state.pendingSeek = createPendingSeek(ep.mixcloudKey, targetSeconds);
  hydrateEpisodeTrackRowsInPlace();

  const row = el.episodeView.querySelector(`.track-row[data-idx="${trackIdx}"]`);
  row?.scrollIntoView({ behavior: 'smooth', block: 'center' });

  el.playerStatus.innerHTML = `
    <span class="player-status-text">Shared track: <strong>${escapeHtml(formatTrackLabel(track))}</strong> (${formatDuration(targetSeconds)})</span>
    <button type="button" class="status-play-btn" data-play-idx="${trackIdx}">&#9654; Play track</button>
  `;
}

function readEmbeddedEpisodeData() {
  const script = el.episodeView?.querySelector('#episode-data');
  if (!script) return null;
  try {
    return JSON.parse(script.textContent || '{}');
  } catch {
    return null;
  }
}

function hydrateEpisodeFromDom(options = {}) {
  const { deepLink = null, updateUrl = true } = options;
  const payload = readEmbeddedEpisodeData();
  if (!payload?.episode) return;

  const ep = payload.episode;
  state.view = 'episode';
  state.selectedList = null;
  state.sharedList = null;
  state.renamingList = false;
  state.selectedEpisode = ep;
  state.tracks = Array.isArray(payload.tracks) ? payload.tracks : [];
  state.emptyTrackSeekSeconds = 0;
  state.activeTrackIndex = -1;
  state.sharedTrackIndex = -1;
  if (state.pendingSeek && state.pendingSeek.startedAt === null) {
    state.pendingSeek = null;
  }

  setSidebarTab('episodes');
  el.collectionHeader.classList.add('hidden');
  getEpisodeHeader()?.classList.remove('hidden');
  updateActiveEpisodeSidebar();
  renderListsSidebar();
  renderSyncOffsetDisplay();

  if (!state.widget && ep.mixcloudKey) {
    mountWidget(ep.mixcloudKey, false).catch(() => {});
  }

  if (!state.tracks.length) {
    const seekAt = deepLink?.seconds || 0;
    state.emptyTrackSeekSeconds = seekAt;
    if (deepLink) {
      syncUrl(ep);
      if (seekAt > 0) state.pendingSeek = createPendingSeek(ep.mixcloudKey, seekAt);
    } else if (updateUrl) {
      syncUrl(ep);
    }
    return;
  }

  if (deepLink) {
    let targetIdx = null;
    if (deepLink.trackIndex !== null && deepLink.trackIndex < state.tracks.length) {
      targetIdx = deepLink.trackIndex;
    } else if (deepLink.seconds !== null) {
      targetIdx = resolveTrackIndexByTime(state.tracks, deepLink.seconds, state.syncOffsetSeconds);
    }
    if (targetIdx !== null && state.tracks[targetIdx]) {
      syncUrl(ep, targetIdx);
      showSharedTrackPrompt(targetIdx);
      return;
    }
    syncUrl(ep);
  } else if (updateUrl) {
    syncUrl(ep);
  }

  hydrateEpisodeTrackRowsInPlace();
  if (state.lastPositionSeconds > 0) {
    updateActiveTrackFromProgress(state.lastPositionSeconds);
  }
}

function loadEpisodeViaHtmx(slug, navOptions = { deepLink: null, updateUrl: true }) {
  state.pendingNavigation = navOptions;
  const url = `./partials/episodes/${encodeURIComponent(slug)}.html`;
  if (window.htmx?.ajax) {
    return window.htmx.ajax('GET', url, { target: '#episode-view', swap: 'innerHTML' });
  }
  return fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    })
    .then((html) => {
      el.episodeView.innerHTML = html;
      const pending = state.pendingNavigation || { deepLink: null, updateUrl: true };
      state.pendingNavigation = null;
      hydrateEpisodeFromDom(pending);
    });
}

function loadFavorites() {
  state.favorites = localStore.listFavorites();
  state.favoriteKeys = new Set(state.favorites.map((f) => makeTrackKey(f.episodeSlug, f.trackIndex)));
  updateCounts();
}

function loadLists() {
  state.lists = localStore.getLists();
  updateCounts();
  renderListsSidebar();
}

function openFavoritesView() {
  state.view = 'favorites';
  state.selectedList = null;
  state.sharedList = null;
  state.renamingList = false;
  document.title = 'Favorites · My Tiny Morning Show';
  setSidebarTab('favorites');
  setDrawerOpen(false);
  renderCurrentView();
}

function openLocalList(listId, options = {}) {
  const { updateUrl = true } = options;
  const list = localStore.getList(listId);
  if (!list) return false;
  state.view = 'list';
  state.selectedList = list;
  state.sharedList = null;
  state.renamingList = false;
  setSidebarTab('lists');
  if (updateUrl) syncListUrl(list);
  setDrawerOpen(false);
  renderCurrentView();
  return true;
}

async function openSharedListFromToken(token) {
  const decoded = decodeSharedList(token);
  if (!decoded) return false;

  const uniqueSlugs = [...new Set(decoded.refs.map((r) => r.episodeSlug))];
  const tracklistsBySlug = new Map();

  await Promise.all(
    uniqueSlugs.map(async (slug) => {
      try {
        const res = await fetch(`./data/tracks/${encodeURIComponent(slug)}.json`);
        if (!res.ok) return;
        tracklistsBySlug.set(slug, await res.json());
      } catch {
        // skip unavailable episode
      }
    }),
  );

  const items = [];
  for (const ref of decoded.refs) {
    const ep = state.episodesBySlug.get(ref.episodeSlug);
    const tracklist = tracklistsBySlug.get(ref.episodeSlug);
    const track = tracklist?.tracks?.[ref.trackIndex];
    if (!ep || !track) continue;
    items.push(buildSavedTrackPayload(ep, track, ref.trackIndex));
  }

  state.view = 'shared-list';
  state.selectedList = null;
  state.sharedList = { name: decoded.name, items };
  state.renamingList = false;
  document.title = `${decoded.name} · My Tiny Morning Show`;
  setSidebarTab('lists');
  setDrawerOpen(false);
  renderCurrentView();
  return true;
}

function toggleFavorite(item) {
  if (!item) return;
  const key = makeTrackKey(item.episodeSlug, item.trackIndex);
  if (state.favoriteKeys.has(key)) {
    localStore.removeFavorite(item.episodeSlug, item.trackIndex);
  } else {
    localStore.addFavorite(item);
  }
  loadFavorites();
  renderCurrentView();
}

function createList(name, items = []) {
  const list = localStore.createList({ name, items });
  if (!list) return null;
  loadLists();
  return list;
}

function addTrackToList(listId, item) {
  const list = localStore.addListItem(listId, item);
  if (!list) return null;
  if (state.selectedList?.id === list.id) {
    state.selectedList = list;
  }
  loadLists();
  renderCurrentView();
  return list;
}

function removeTrackFromList(listId, episodeSlug, trackIndex) {
  const removed = localStore.removeListItem(listId, episodeSlug, trackIndex);
  if (!removed) return false;
  if (state.selectedList?.id === listId) {
    state.selectedList = localStore.getList(listId);
  }
  loadLists();
  renderCurrentView();
  return true;
}

function isTrackInLocalList(listId, trackKey) {
  const list = localStore.getList(listId);
  if (!list) return false;
  return list.items.some((it) => makeTrackKey(it.episodeSlug, it.trackIndex) === trackKey);
}

function renderListModalOptions() {
  if (!state.modalTrack) return;
  const key = makeTrackKey(state.modalTrack.episodeSlug, state.modalTrack.trackIndex);
  if (!state.lists.length) {
    el.listModalOptions.innerHTML = '<div class="status" style="padding:12px;">No lists yet. Create one below.</div>';
    return;
  }
  el.listModalOptions.innerHTML = state.lists.map((l) => {
    const inList = isTrackInLocalList(l.id, key);
    return `
      <button type="button" class="modal-list-row ${inList ? 'in-list' : ''}" data-modal-list-id="${escapeHtml(l.id)}">
        <span>${escapeHtml(l.name)}</span>
        <span class="badge">${inList ? 'Added' : '+ Add'}</span>
      </button>
    `;
  }).join('');
}

function openListModal(item) {
  state.modalTrack = item;
  el.listModalTrack.textContent = formatTrackLabel(item);
  el.modalNewListName.value = '';
  el.listModal.classList.remove('hidden');
  renderListModalOptions();
}

function closeListModal() {
  state.modalTrack = null;
  el.listModal.classList.add('hidden');
}

async function copyToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  if (!ok) throw new Error('Copy failed');
}

async function shareTrack(trackPayload, btn) {
  if (!trackPayload) return;
  const url = buildTrackUrl(window.location.href, trackPayload.episodeSlug, trackPayload.trackIndex);
  const label = formatTrackLabel(trackPayload);
  const isTouchDevice = window.matchMedia?.('(pointer: coarse)').matches;

  if (isTouchDevice && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: label,
        text: trackPayload.episodeName ? `${label} — ${trackPayload.episodeName}` : label,
        url,
      });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }

  try {
    await copyToClipboard(url);
    if (btn) {
      clearTimeout(btn._copiedTimer);
      btn.classList.add('copied');
      btn.innerHTML = CHECK_ICON_SVG;
      btn.title = 'Link copied!';
      btn._copiedTimer = setTimeout(() => {
        btn.classList.remove('copied');
        btn.innerHTML = SHARE_ICON_SVG;
        btn.title = 'Share track link';
      }, 1800);
    }
  } catch (err) {
    console.error(err);
    el.playerStatus.textContent = `Could not copy link: ${url}`;
  }
}

async function shareList(list, btn) {
  if (!list) return;
  const url = buildSharedListUrl(window.location.href, list);
  const isTouchDevice = window.matchMedia?.('(pointer: coarse)').matches;

  if (isTouchDevice && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: list.name,
        text: `${list.name} · My Tiny Morning Show`,
        url,
      });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }

  try {
    await copyToClipboard(url);
    if (btn) {
      clearTimeout(btn._copiedTimer);
      btn.classList.add('copied');
      btn.innerHTML = `${CHECK_ICON_SVG} Copied!`;
      btn._copiedTimer = setTimeout(() => {
        btn.classList.remove('copied');
        btn.innerHTML = `${SHARE_ICON_SVG} Share list`;
      }, 1800);
    }
  } catch (err) {
    console.error(err);
    el.playerStatus.textContent = `Could not copy link: ${url}`;
  }
}

function getSavedTrackFromRow(row) {
  if (state.view === 'favorites') {
    return state.favorites[Number(row.dataset.savedIdx)] || null;
  }
  if (state.view === 'list' && state.selectedList) {
    return state.selectedList.items[Number(row.dataset.savedIdx)] || null;
  }
  if (state.view === 'shared-list' && state.sharedList) {
    return state.sharedList.items[Number(row.dataset.savedIdx)] || null;
  }
  const idx = Number(row.dataset.idx);
  const track = state.tracks[idx];
  const ep = state.selectedEpisode;
  if (!track || !ep) return null;
  return buildSavedTrackPayload(ep, track, idx);
}

// HTMX lifecycle hook: hydrate episode state whenever #episode-view is swapped
document.body.addEventListener('htmx:afterSwap', (e) => {
  if (e.detail?.target?.id !== 'episode-view') return;
  const nav = state.pendingNavigation || { deepLink: null, updateUrl: true };
  state.pendingNavigation = null;
  hydrateEpisodeFromDom(nav);
});

el.episodesToggle.addEventListener('click', () => {
  setDrawerOpen(!el.sidebar.classList.contains('open'));
});

el.drawerClose.addEventListener('click', () => setDrawerOpen(false));
el.drawerBackdrop.addEventListener('click', () => setDrawerOpen(false));

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!el.listModal.classList.contains('hidden')) {
      closeListModal();
      return;
    }
    setDrawerOpen(false);
  }
});

el.sidebarTabs.forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    if (tab === 'favorites') {
      openFavoritesView();
      return;
    }
    setSidebarTab(tab);
    if (tab === 'episodes' && state.view !== 'episode' && state.selectedEpisode) {
      loadEpisodeViaHtmx(state.selectedEpisode.slug, { deepLink: null, updateUrl: true });
    }
  });
});

el.episodeList.addEventListener('click', (e) => {
  const btn = e.target.closest('.episode-item');
  if (!btn) return;
  setDrawerOpen(false);
  state.pendingNavigation = { deepLink: null, updateUrl: true };
});

el.listsList.addEventListener('click', (e) => {
  const btn = e.target.closest('.list-item');
  if (!btn) return;
  openLocalList(btn.dataset.listId);
});

el.createListForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const list = createList(el.newListName.value);
  if (list) {
    el.newListName.value = '';
    openLocalList(list.id);
  }
});

el.collectionHeader.addEventListener('click', (e) => {
  const shareBtn = e.target.closest('#share-list-btn');
  if (shareBtn) {
    const targetList = state.view === 'shared-list' ? state.sharedList : state.selectedList;
    if (targetList) shareList(targetList, shareBtn);
    return;
  }

  if (e.target.closest('#save-shared-list-btn') && state.sharedList) {
    const saved = createList(state.sharedList.name, state.sharedList.items);
    if (saved) openLocalList(saved.id, { updateUrl: true });
    return;
  }

  if (!state.selectedList) return;
  if (e.target.closest('#rename-list-btn')) {
    state.renamingList = true;
    renderCollectionHeader();
    return;
  }
  if (e.target.closest('#cancel-rename-btn')) {
    state.renamingList = false;
    renderCollectionHeader();
    return;
  }
  if (e.target.closest('#delete-list-btn')) {
    const listId = state.selectedList.id;
    if (localStore.deleteList(listId)) {
      state.selectedList = null;
      loadLists();
      if (state.episodes.length) {
        loadEpisodeViaHtmx(state.episodes[0].slug, { deepLink: null, updateUrl: true });
      } else {
        openFavoritesView();
      }
    }
  }
});

el.collectionHeader.addEventListener('submit', (e) => {
  const form = e.target.closest('#rename-list-form');
  if (!form || !state.selectedList) return;
  e.preventDefault();
  const input = document.getElementById('rename-list-input');
  const nextName = input?.value.trim();
  if (!nextName) return;
  const updated = localStore.updateList(state.selectedList.id, { name: nextName });
  if (updated) {
    state.selectedList = updated;
    state.renamingList = false;
    syncListUrl(updated);
    loadLists();
    renderCurrentView();
  }
});

el.listModalClose.addEventListener('click', closeListModal);
el.listModal.addEventListener('click', (e) => {
  if (e.target === el.listModal) closeListModal();
});

el.listModalOptions.addEventListener('click', (e) => {
  const btn = e.target.closest('.modal-list-row');
  if (!btn || !state.modalTrack) return;
  const listId = btn.dataset.modalListId;
  const key = makeTrackKey(state.modalTrack.episodeSlug, state.modalTrack.trackIndex);
  if (isTrackInLocalList(listId, key)) {
    removeTrackFromList(listId, state.modalTrack.episodeSlug, state.modalTrack.trackIndex);
  } else {
    addTrackToList(listId, state.modalTrack);
  }
  renderListModalOptions();
});

el.modalCreateListForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!state.modalTrack) return;
  const list = createList(el.modalNewListName.value);
  if (!list) return;
  el.modalNewListName.value = '';
  addTrackToList(list.id, state.modalTrack);
  renderListModalOptions();
});

el.playerStatus.addEventListener('click', (e) => {
  const btn = e.target.closest('.status-play-btn');
  if (!btn) return;
  playTrack(Number(btn.dataset.playIdx));
});

el.episodeView.addEventListener('click', (e) => {
  const nudgeBtn = e.target.closest('.sync-control button');
  if (nudgeBtn) {
    state.syncOffsetSeconds += Number(nudgeBtn.dataset.nudge);
    renderSyncOffsetDisplay();
    if (state.sharedTrackIndex >= 0 && state.tracks[state.sharedTrackIndex]) {
      showSharedTrackPrompt(state.sharedTrackIndex);
      return;
    }
    hydrateEpisodeTrackRowsInPlace();
    return;
  }

  if (e.target.closest('#play-full-ep') && state.selectedEpisode) {
    ensureWidgetForEpisode(state.selectedEpisode.mixcloudKey, state.emptyTrackSeekSeconds);
    return;
  }

  const row = e.target.closest('.track-row');
  if (!row) return;

  const favBtn = e.target.closest('.fav-btn');
  if (favBtn) {
    toggleFavorite(getSavedTrackFromRow(row));
    return;
  }

  const listAddBtn = e.target.closest('.list-add-btn');
  if (listAddBtn) {
    const item = getSavedTrackFromRow(row);
    if (item) openListModal(item);
    return;
  }

  const removeBtn = e.target.closest('.remove-item-btn');
  if (removeBtn && state.selectedList) {
    const item = getSavedTrackFromRow(row);
    if (item) removeTrackFromList(state.selectedList.id, item.episodeSlug, item.trackIndex);
    return;
  }

  const shareBtn = e.target.closest('.share-btn');
  if (shareBtn) {
    shareTrack(getSavedTrackFromRow(row), shareBtn);
    return;
  }

  if (state.view === 'episode') {
    playTrack(Number(row.dataset.idx));
  } else {
    playSavedTrack(getSavedTrackFromRow(row));
  }
});

el.trackSearch.addEventListener('input', (e) => {
  state.filter = e.target.value;
  if (state.view === 'episode') {
    renderTracks();
  } else {
    renderCurrentView();
  }
});

async function init() {
  const deepLink = parseDeepLink(window.location.search);
  loadFavorites();
  loadLists();

  try {
    const res = await fetch('./data/episodes.json');
    if (res.ok) {
      const data = await res.json();
      state.episodes = data.episodes || [];
      state.episodesBySlug = new Map(state.episodes.map((ep) => [ep.slug, ep]));
      updateCounts();
    }
  } catch {
    // fallback to pre-rendered DOM if episodes.json fails
  }

  if (deepLink.shared) {
    const opened = await openSharedListFromToken(deepLink.shared);
    if (opened) return;
    el.playerStatus.textContent = 'Shared list not found; showing latest episode.';
    hydrateEpisodeFromDom({ updateUrl: false });
    return;
  }

  if (deepLink.list) {
    const opened = openLocalList(deepLink.list, { updateUrl: true });
    if (opened) return;
    el.playerStatus.textContent = 'Shared list not found; showing latest episode.';
    hydrateEpisodeFromDom({ updateUrl: false });
    return;
  }

  if (deepLink.ep) {
    const matched = state.episodesBySlug.get(deepLink.ep) || null;
    if (!matched) {
      el.playerStatus.textContent = 'Shared episode not found; showing latest episode.';
      hydrateEpisodeFromDom({ updateUrl: false });
      return;
    }

    const embedded = readEmbeddedEpisodeData();
    if (embedded?.episode?.slug === matched.slug) {
      hydrateEpisodeFromDom({ deepLink, updateUrl: true });
    } else {
      await loadEpisodeViaHtmx(matched.slug, { deepLink, updateUrl: true });
    }

    const epBtn = el.episodeList.querySelector(`.episode-item[data-slug="${CSS.escape(matched.slug)}"]`);
    epBtn?.scrollIntoView({ block: 'nearest' });
    return;
  }

  hydrateEpisodeFromDom({ updateUrl: false });
}

initTheme();
init();
