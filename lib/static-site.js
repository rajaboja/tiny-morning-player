import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatDuration,
  escapeHtml,
  formatEpisodeLength,
  formatEpisodeDate,
  extractEpisodeSubtitle,
  formatTrackLabel,
} from '../public/lib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const DEFAULT_OUT_DIR = path.resolve(__dirname, '..', 'dist');
const STATIC_ASSETS = ['styles.css', 'app.js', 'lib.js', 'storage.js'];

export const HTMX_CDN_URL = 'https://cdn.jsdelivr.net/npm/htmx.org@2.0.11/dist/htmx.min.js';
export const HTMX_CDN_INTEGRITY = 'sha384-2OatzQy1H+Zd/IIrjr1TcuDGqLXeHhbooAyJY1KdQMKnr4LZ22k31GBLdYKHmVjg';

const SHARE_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>';
const HEART_OUTLINE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
const LIST_ADD_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';

function safeJsonForScript(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function renderEpisodeSidebarButton(ep, idx, isFirst) {
  const dur = formatEpisodeLength(ep.audioLength);
  const formattedDate = formatEpisodeDate(ep.date);
  const primary = formattedDate || ep.date || ep.name || 'Unknown date';
  const subtitle = formattedDate || ep.date ? extractEpisodeSubtitle(ep.name) : '';
  const durHtml = dur ? `<span class="episode-duration">${escapeHtml(dur)}</span>` : '';
  const subtitleHtml = subtitle ? `<div class="episode-name">${escapeHtml(subtitle)}</div>` : '';
  const partialUrl = `./partials/episodes/${encodeURIComponent(ep.slug)}.html`;
  return `
      <button type="button" class="episode-item${isFirst ? ' active' : ''}" data-idx="${idx}" data-slug="${escapeHtml(ep.slug)}" hx-get="${partialUrl}" hx-target="#episode-view" hx-swap="innerHTML" title="${escapeHtml(ep.name || primary)}">
        ${ep.picture ? `<img src="${escapeHtml(ep.picture)}" alt="" loading="lazy">` : ''}
        <div class="episode-info">
          <div class="episode-row">
            <span class="episode-date">${escapeHtml(primary)}</span>
            ${durHtml}
          </div>
          ${subtitleHtml}
        </div>
      </button>`;
}

export function renderEpisodePartial(episode, tracklist = {}) {
  const tracks = Array.isArray(tracklist?.tracks) ? tracklist.tracks : [];
  const description = tracklist?.description || '';
  const spinitronStyle = episode.spinitronUrl ? '' : ' style="display:none"';
  const spinitronHref = episode.spinitronUrl ? ` href="${escapeHtml(episode.spinitronUrl)}"` : '';
  const artSrc = episode.picture ? ` src="${escapeHtml(episode.picture)}"` : '';

  let tracklistHtml;
  if (!tracks.length) {
    tracklistHtml = `
      <div class="status">
        No tracklist available for ${escapeHtml(episode.date || 'this episode')}.
        <br><br>
        <button type="button" id="play-full-ep" class="play-btn" style="width:auto;padding:6px 14px;border-radius:6px;">
          Play full episode on Mixcloud
        </button>
      </div>`;
  } else {
    const rows = tracks.map((t, idx) => {
      const label = formatTrackLabel(t);
      const offset = Math.max(0, Math.floor(t.offsetSeconds || 0));
      return `
        <tr class="track-row" data-idx="${idx}">
          <td class="track-play">
            <button type="button" class="play-btn" aria-label="Play ${escapeHtml(t.song)}">&#9654;</button>
          </td>
          <td class="track-offset">
            <div>${formatDuration(offset)}</div>
          </td>
          <td class="track-info">
            <div class="track-song">${escapeHtml(t.song)}</div>
            <div class="track-artist">${escapeHtml(t.artist)}</div>
          </td>
          <td class="track-album">${escapeHtml(t.album)}</td>
          <td class="track-share">
            <div class="track-actions-wrap">
              <button type="button" class="fav-btn" aria-label="Add to favorites: ${escapeHtml(label)}" aria-pressed="false" title="Favorite track">${HEART_OUTLINE_SVG}</button>
              <button type="button" class="list-add-btn" aria-label="Add ${escapeHtml(label)} to list" title="Add to list">${LIST_ADD_SVG}</button>
              <button type="button" class="share-btn" aria-label="Share ${escapeHtml(label)}" title="Share track link">${SHARE_ICON_SVG}</button>
            </div>
          </td>
        </tr>`;
    }).join('');

    tracklistHtml = `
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
        <tbody>${rows}
        </tbody>
      </table>`;
  }

  const payload = {
    episode,
    description,
    tracks,
  };

  return `<div id="episode-header" class="episode-header">
  <img id="ep-art" class="ep-art"${artSrc} alt="">
  <div class="ep-meta">
    <h2 id="ep-title">${escapeHtml(episode.name)}</h2>
    <p id="ep-desc" class="ep-desc">${escapeHtml(description)}</p>
    <div class="ep-links">
      <a id="ep-mixcloud-link" href="${escapeHtml(episode.mixcloudUrl)}" target="_blank" rel="noopener">Mixcloud</a>
      <a id="ep-spinitron-link"${spinitronHref} target="_blank" rel="noopener"${spinitronStyle}>Spinitron</a>
      <div class="sync-control" title="Adjust seek offset if recording starts slightly before or after 8:00 AM">
        <span>Sync:</span>
        <button type="button" data-nudge="-30">-30s</button>
        <button type="button" data-nudge="-10">-10s</button>
        <span id="sync-value">0s</span>
        <button type="button" data-nudge="10">+10s</button>
        <button type="button" data-nudge="30">+30s</button>
      </div>
    </div>
  </div>
</div>
<div id="tracklist-container" class="tracklist-container">${tracklistHtml}
</div>
<script type="application/json" id="episode-data">${safeJsonForScript(payload)}</script>
`;
}

export function renderIndexHtml(episodes = [], initialEpisodePartial = '') {
  const sidebarItems = episodes.length
    ? episodes.map((ep, idx) => renderEpisodeSidebarButton(ep, idx, idx === 0)).join('')
    : '<div class="status">No episodes found.</div>';

  const initialViewHtml = initialEpisodePartial || '<div id="tracklist-container" class="tracklist-container"><div class="status">Select an episode to view its tracklist.</div></div>';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="theme-color" content="#1c1a18">
  <script>
    (function () {
      var saved = null;
      try { saved = localStorage.getItem('theme'); } catch (e) {}
      var prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
      var theme = (saved === 'light' || saved === 'dark') ? saved : (prefersLight ? 'light' : 'dark');
      document.documentElement.dataset.theme = theme;
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', theme === 'light' ? '#f3f1ec' : '#1c1a18');
    })();
  </script>
  <title>My Tiny Morning Show — Track Player</title>
  <link rel="stylesheet" href="./styles.css">
</head>
<body>
  <div class="app">
    <header class="topbar">
      <div class="topbar-row">
        <button id="episodes-toggle" type="button" class="episodes-toggle" aria-controls="sidebar" aria-expanded="false">
          &#9776; Episodes
        </button>
        <div class="brand">
          <h1>My Tiny Morning Show</h1>
          <span class="subtitle">Bob Boilen &middot; WOWD 94.3 FM &middot; Mixcloud + Spinitron</span>
        </div>
      </div>
      <div class="topbar-actions">
        <input id="track-search" type="search" placeholder="Filter songs or artists..." autocomplete="off">
        <button id="theme-toggle" type="button" class="theme-toggle" aria-label="Switch to light mode" title="Switch to light mode"></button>
      </div>
    </header>

    <div class="layout">
      <div id="drawer-backdrop" class="drawer-backdrop" aria-hidden="true"></div>
      <aside id="sidebar" class="sidebar">
        <div class="sidebar-header">
          <div class="sidebar-tabs" role="tablist" aria-label="Library navigation">
            <button type="button" class="sidebar-tab active" data-tab="episodes" role="tab" aria-selected="true">
              Episodes <span id="episode-count" class="badge">${episodes.length}</span>
            </button>
            <button type="button" class="sidebar-tab" data-tab="favorites" role="tab" aria-selected="false">
              Favs <span id="favorites-count" class="badge">0</span>
            </button>
            <button type="button" class="sidebar-tab" data-tab="lists" role="tab" aria-selected="false">
              Lists <span id="lists-count" class="badge">0</span>
            </button>
          </div>
          <button id="drawer-close" type="button" class="drawer-close" aria-label="Close episodes">&times;</button>
        </div>
        <div id="episode-list" class="episode-list">${sidebarItems}
        </div>
        <div id="lists-panel" class="lists-panel hidden">
          <form id="create-list-form" class="create-list-form">
            <input id="new-list-name" type="text" placeholder="New list name..." maxlength="120" autocomplete="off" required>
            <button type="submit" class="primary-btn">Create</button>
          </form>
          <div id="lists-list" class="lists-list">
            <div class="status">No lists yet.</div>
          </div>
        </div>
      </aside>

      <main class="main">
        <div id="collection-header" class="collection-header hidden">
          <div class="collection-meta">
            <h2 id="collection-title"></h2>
            <p id="collection-subtitle" class="ep-desc"></p>
          </div>
          <div id="collection-actions" class="collection-actions"></div>
        </div>

        <div id="episode-view">
${initialViewHtml}
        </div>
      </main>
    </div>

    <footer class="player-bar">
      <div id="player-status" class="player-status">Pick a track to play it in Mixcloud</div>
      <div id="player-mount" class="player-mount"></div>
    </footer>
  </div>

  <div id="list-modal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="list-modal-title">
    <div class="modal-card">
      <div class="modal-header">
        <h3 id="list-modal-title">Add to list</h3>
        <button id="list-modal-close" type="button" class="icon-btn" aria-label="Close">&times;</button>
      </div>
      <p id="list-modal-track" class="modal-track-label"></p>
      <div id="list-modal-options" class="modal-list-options"></div>
      <form id="modal-create-list-form" class="create-list-form modal-create-form">
        <input id="modal-new-list-name" type="text" placeholder="Create new list & add..." maxlength="120" autocomplete="off" required>
        <button type="submit" class="primary-btn">Add</button>
      </form>
    </div>
  </div>

  <script src="${HTMX_CDN_URL}" integrity="${HTMX_CDN_INTEGRITY}" crossorigin="anonymous"></script>
  <script src="https://widget.mixcloud.com/media/js/widgetApi.js"></script>
  <script type="module" src="./app.js"></script>
</body>
</html>
`;
}

export async function buildStaticSite(store, options = {}) {
  const outDir = path.resolve(options.outDir || DEFAULT_OUT_DIR);
  const publicDir = path.resolve(options.publicDir || DEFAULT_PUBLIC_DIR);

  const partialsDir = path.join(outDir, 'partials', 'episodes');
  const tracksDataDir = path.join(outDir, 'data', 'tracks');

  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(partialsDir, { recursive: true });
  await fs.mkdir(tracksDataDir, { recursive: true });

  const episodes = await store.getEpisodes();
  let initialPartial = '';
  let trackCount = 0;

  for (let i = 0; i < episodes.length; i++) {
    const ep = episodes[i];
    const archived = await store.getEpisodeTracks(ep.slug);
    const trackPayload = archived
      ? {
          source: archived.source,
          slug: archived.slug,
          spinitronId: archived.spinitronId,
          spinitronUrl: archived.spinitronUrl,
          description: archived.description || '',
          tracks: archived.tracks || [],
        }
      : {
          source: 'db',
          slug: ep.slug,
          spinitronId: ep.spinitronId || null,
          spinitronUrl: ep.spinitronUrl || null,
          description: '',
          tracks: [],
        };

    trackCount += trackPayload.tracks.length;
    const partialHtml = renderEpisodePartial(ep, trackPayload);
    if (i === 0) initialPartial = partialHtml;

    await Promise.all([
      fs.writeFile(path.join(partialsDir, `${ep.slug}.html`), partialHtml, 'utf8'),
      fs.writeFile(path.join(tracksDataDir, `${ep.slug}.json`), JSON.stringify(trackPayload), 'utf8'),
    ]);
  }

  await Promise.all([
    fs.writeFile(path.join(outDir, 'index.html'), renderIndexHtml(episodes, initialPartial), 'utf8'),
    fs.writeFile(path.join(outDir, 'data', 'episodes.json'), JSON.stringify({ episodes }), 'utf8'),
    fs.writeFile(path.join(outDir, '.nojekyll'), '', 'utf8'),
    ...STATIC_ASSETS.map((file) =>
      fs.copyFile(path.join(publicDir, file), path.join(outDir, file)),
    ),
  ]);

  return {
    outDir,
    episodeCount: episodes.length,
    partialCount: episodes.length,
    trackCount,
  };
}
