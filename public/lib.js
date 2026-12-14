export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const EPISODE_DATE_SEGMENT_RE = /^(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|occ?t(?:ober)?|nov(?:ember)?|dec(?:ember)?)[,\s]+\d{1,2}(?:st|nd|rd|th)?[,\s]+\d{4}|\d{4}-?\d{2}-?\d{2})(?:\s*(?:\(fixed\)|v\d+))?$/i;
const EPISODE_HOST_SEGMENT_RE = /^(?:(?:with\s+)?(?:host(?:ed\s+by)?)[,:\s]+)?bob\s+boilen(?:\s*,?\s*(?:host|picks))?$/i;
const EPISODE_SHOW_SEGMENT_RE = /^(?:on\s+)?my\s+tiny\s+morning\s+show(?:\s+\d{4})?(?:\s*\(([^)]+)\))?$/i;

export function formatEpisodeLength(seconds) {
  if (!seconds) return '';
  const mins = Math.round(seconds / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

export function formatEpisodeDate(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return '';
  return `${SHORT_MONTHS[monthIdx]} ${day}, ${m[1]}`;
}

export function extractEpisodeSubtitle(name) {
  if (!name) return '';
  const rawSegments = String(name)
    .split(/\s+[-–—]\s+|,\s+(?=(?:on\s+)?my\s+tiny\s+morning\s+show\b)/i)
    .map((s) => s.trim())
    .filter(Boolean);
  const kept = [];
  for (const seg of rawSegments) {
    const showMatch = seg.match(EPISODE_SHOW_SEGMENT_RE);
    if (showMatch) {
      if (showMatch[1]?.trim()) kept.push(showMatch[1].trim());
      continue;
    }
    if (EPISODE_HOST_SEGMENT_RE.test(seg)) continue;
    if (EPISODE_DATE_SEGMENT_RE.test(seg)) continue;
    kept.push(seg);
  }
  return kept.join(' — ');
}

export function formatTrackLabel(track) {
  if (track.artist && track.song) return `${track.artist} — ${track.song}`;
  return track.song || track.artist || 'Track';
}

const SLUG_RE = /^[a-z0-9-]+$/i;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const MAX_SHARED_TOKEN_LEN = 8192;

function resolveAppBaseUrl(baseUrl) {
  const url = new URL('./', baseUrl);
  url.search = '';
  url.hash = '';
  return url;
}

function encodeUtf8Base64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeUtf8Base64Url(token) {
  if (typeof token !== 'string' || !token || token.length > MAX_SHARED_TOKEN_LEN || !BASE64URL_RE.test(token)) {
    return null;
  }
  const padded = token.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (token.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function parseDeepLink(search) {
  const params = new URLSearchParams(search);
  const ep = params.get('ep')?.trim() || null;
  const list = params.get('list')?.trim() || null;
  const shared = params.get('shared')?.trim() || null;
  const trackRaw = params.get('track')?.trim() || '';
  const tRaw = params.get('t')?.trim() || '';
  const trackNum = /^\d+$/.test(trackRaw) ? Number(trackRaw) : null;
  const trackIndex = trackNum && trackNum >= 1 ? trackNum - 1 : null;
  const seconds = /^\d+$/.test(tRaw) ? Number(tRaw) : null;
  return { ep, list, shared, trackIndex, seconds };
}

export function buildTrackUrl(baseUrl, epSlug, trackIdx = null) {
  const url = resolveAppBaseUrl(baseUrl);
  if (epSlug) url.searchParams.set('ep', epSlug);
  if (trackIdx !== null && trackIdx >= 0) {
    url.searchParams.set('track', String(trackIdx + 1));
  }
  return url.toString();
}

export function buildListUrl(baseUrl, listId) {
  const url = resolveAppBaseUrl(baseUrl);
  if (listId) url.searchParams.set('list', listId);
  return url.toString();
}

export function encodeSharedList(list) {
  const name = String(list?.name || '').trim().slice(0, 120);
  if (!name) return '';
  const seen = new Set();
  const tracks = [];
  for (const item of list?.items || []) {
    const slug = String(item?.episodeSlug || '').trim();
    const trackIndex = Number(item?.trackIndex);
    if (!SLUG_RE.test(slug) || !Number.isInteger(trackIndex) || trackIndex < 0) continue;
    const key = `${slug}:${trackIndex}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tracks.push([slug, trackIndex]);
  }
  return encodeUtf8Base64Url(JSON.stringify({ n: name, t: tracks }));
}

export function decodeSharedList(token) {
  const raw = decodeUtf8Base64Url(token);
  if (!raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const name = typeof parsed.n === 'string' ? parsed.n.trim().slice(0, 120) : '';
  if (!name || !Array.isArray(parsed.t)) return null;

  const seen = new Set();
  const refs = [];
  for (const entry of parsed.t) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const slug = typeof entry[0] === 'string' ? entry[0].trim() : '';
    const trackIndex = entry[1];
    if (!SLUG_RE.test(slug) || !Number.isInteger(trackIndex) || trackIndex < 0) return null;
    const key = `${slug}:${trackIndex}`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push({ episodeSlug: slug, trackIndex });
  }
  return { name, refs };
}

export function buildSharedListUrl(baseUrl, list) {
  const url = resolveAppBaseUrl(baseUrl);
  const token = encodeSharedList(list);
  if (token) url.searchParams.set('shared', token);
  return url.toString();
}

export function makeTrackKey(episodeSlug, trackIndex) {
  return `${episodeSlug}:${trackIndex}`;
}

export function resolveTrackIndexByTime(tracks, seconds, syncOffsetSeconds = 0) {
  if (!tracks.length) return null;
  let idx = 0;
  for (let i = 0; i < tracks.length; i++) {
    const start = Math.max(0, tracks[i].offsetSeconds + syncOffsetSeconds);
    if (seconds >= start) idx = i;
    else break;
  }
  return idx;
}

export function filterTracks(tracks, query) {
  const q = String(query || '').trim().toLowerCase();
  return tracks
    .map((t, idx) => ({ ...t, _idx: idx }))
    .filter((t) => {
      if (!q) return true;
      return (
        (t.song || '').toLowerCase().includes(q) ||
        (t.artist || '').toLowerCase().includes(q) ||
        (t.album || '').toLowerCase().includes(q)
      );
    });
}

export const SEEK_TOLERANCE_SECONDS = 5;
export const SEEK_RETRY_COOLDOWN_MS = 900;
export const SEEK_MAX_ATTEMPTS = 8;
export const SEEK_WINDOW_MS = 20000;

export function createPendingSeek(mixcloudKey, targetSeconds) {
  const target = Math.max(0, Math.floor(targetSeconds || 0));
  if (!mixcloudKey || target <= 0) return null;
  return {
    mixcloudKey,
    target,
    startedAt: null,
    attempts: 0,
    lastSeekAt: 0,
    nearTargetPos: null,
    nearTargetTicks: 0,
  };
}

export function clampSeekTarget(targetSeconds, duration) {
  const target = Math.max(0, Math.floor(targetSeconds || 0));
  if (typeof duration === 'number' && duration > 0) {
    return Math.min(target, Math.max(0, Math.floor(duration) - 2));
  }
  return target;
}

export function evaluateSeekAttempt(pending, loadedMixcloudKey, now, duration) {
  if (!pending || pending.mixcloudKey !== loadedMixcloudKey) {
    return { action: 'wait', target: null, nextPending: pending };
  }
  const startedAt = pending.startedAt ?? now;
  if (now - startedAt > SEEK_WINDOW_MS || pending.attempts >= SEEK_MAX_ATTEMPTS) {
    return { action: 'clear', target: null, nextPending: null };
  }
  if (pending.lastSeekAt && now - pending.lastSeekAt < SEEK_RETRY_COOLDOWN_MS) {
    return { action: 'wait', target: null, nextPending: { ...pending, startedAt } };
  }
  return {
    action: 'seek',
    target: clampSeekTarget(pending.target, duration),
    nextPending: {
      ...pending,
      startedAt,
      attempts: pending.attempts + 1,
      lastSeekAt: now,
    },
  };
}

export function evaluateSeekProgress(pending, loadedMixcloudKey, position, duration, now) {
  if (typeof duration === 'number' && duration <= 0) {
    return { action: 'ignore', seekTarget: null, nextPending: pending, ignorePosition: true };
  }

  if (!pending || pending.mixcloudKey !== loadedMixcloudKey) {
    return { action: 'none', seekTarget: null, nextPending: pending, ignorePosition: false };
  }

  if (typeof duration !== 'number') {
    if (position <= 0) {
      return { action: 'wait', seekTarget: null, nextPending: pending, ignorePosition: false };
    }
    if (Math.abs(position - pending.target) > SEEK_TOLERANCE_SECONDS) {
      return { action: 'seek', seekTarget: pending.target, nextPending: null, ignorePosition: false };
    }
    return { action: 'confirmed', seekTarget: null, nextPending: null, ignorePosition: false };
  }

  const effectiveTarget = clampSeekTarget(pending.target, duration);
  if (Math.abs(position - effectiveTarget) <= SEEK_TOLERANCE_SECONDS) {
    if (pending.nearTargetPos !== null && position > pending.nearTargetPos) {
      return { action: 'confirmed', seekTarget: null, nextPending: null, ignorePosition: false };
    }
    const nextTicks = pending.nearTargetTicks + 1;
    if (nextTicks >= 3) {
      return { action: 'confirmed', seekTarget: null, nextPending: null, ignorePosition: false };
    }
    const nextNearPos = pending.nearTargetPos === null ? position : Math.min(pending.nearTargetPos, position);
    return {
      action: 'wait',
      seekTarget: null,
      nextPending: {
        ...pending,
        startedAt: pending.startedAt ?? now,
        nearTargetPos: nextNearPos,
        nearTargetTicks: nextTicks,
      },
      ignorePosition: false,
    };
  }

  const resetPending = { ...pending, nearTargetPos: null, nearTargetTicks: 0 };
  const attempt = evaluateSeekAttempt(resetPending, loadedMixcloudKey, now, duration);
  if (attempt.action === 'clear') {
    return { action: 'clear', seekTarget: null, nextPending: null, ignorePosition: false };
  }
  return {
    action: attempt.action,
    seekTarget: attempt.target,
    nextPending: attempt.nextPending,
    ignorePosition: true,
  };
}

export const THEME_STORAGE_KEY = 'theme';

export function resolveInitialTheme(savedTheme, prefersLight = false) {
  if (savedTheme === 'light' || savedTheme === 'dark') {
    return savedTheme;
  }
  return prefersLight ? 'light' : 'dark';
}

export function getNextTheme(currentTheme) {
  return currentTheme === 'dark' ? 'light' : 'dark';
}

export function getThemeMetaColor(theme) {
  return theme === 'light' ? '#f3f1ec' : '#1c1a18';
}

export function buildMixcloudEmbedUrl(mixcloudKey, { autoplay = false, theme = 'dark' } = {}) {
  const lightParam = theme === 'light' ? '&light=1' : '';
  return `https://player-widget.mixcloud.com/widget/iframe/?hide_cover=1&mini=1${lightParam}&autoplay=${autoplay ? 1 : 0}&feed=${encodeURIComponent(mixcloudKey)}`;
}
