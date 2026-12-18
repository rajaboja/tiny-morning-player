const MIXCLOUD_USER = 'bob-boilen';
const MIXCLOUD_API = `https://api.mixcloud.com/${MIXCLOUD_USER}/cloudcasts/?limit=50`;
const MIXCLOUD_GRAPHQL = 'https://app.mixcloud.com/graphql';
const SPINITRON_SHOW_URL = 'https://spinitron.com/WOWD/show/256073/My-Tiny-Morning-Show?bodyclass=wowd-schedule';
const SPINITRON_PL_BASE = 'https://spinitron.com/WOWD/pl/';

const EPISODES_TTL_MS = 15 * 60 * 1000;
const TRACKS_TTL_MS = 60 * 60 * 1000;
const COMPLETE_TRACKS_TTL_MS = 24 * 60 * 60 * 1000;
const FALLBACK_TTL_MS = 60 * 1000;

const cache = {
  episodes: { data: null, expiresAt: 0 },
  tracks: new Map(),
  mixcloudTracks: new Map(),
};

export function clearCache() {
  cache.episodes = { data: null, expiresAt: 0 };
  cache.tracks.clear();
  cache.mixcloudTracks.clear();
}

const MONTHS = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, occt: 10, occtober: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const SHOW_TIME_ZONE = 'America/New_York';
const DATE_FORMATTER_CACHE = new Map();

function getDateFormatter(timeZone) {
  let fmt = DATE_FORMATTER_CACHE.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    DATE_FORMATTER_CACHE.set(timeZone, fmt);
  }
  return fmt;
}

export function isoDateInTimeZone(isoTimestamp, timeZone = SHOW_TIME_ZONE) {
  if (!isoTimestamp) return null;
  const ts = Date.parse(isoTimestamp);
  if (Number.isNaN(ts)) return null;
  const formatted = getDateFormatter(timeZone).format(new Date(ts));
  return /^\d{4}-\d{2}-\d{2}$/.test(formatted) ? formatted : null;
}

export function shiftIsoDate(isoDate, deltaDays) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  return d.toISOString().slice(0, 10);
}

export function matchSpinitronEpisode(episodeDate, spinitronByDate, { maxDaysDiff = 3, usedIds = null } = {}) {
  if (!episodeDate || !spinitronByDate?.size) return null;
  const isAvailable = (sp) => sp && (!usedIds || !usedIds.has(sp.spinitronId));

  const exact = spinitronByDate.get(episodeDate);
  if (isAvailable(exact)) return exact;

  for (let delta = 1; delta <= maxDaysDiff; delta++) {
    const earlier = spinitronByDate.get(shiftIsoDate(episodeDate, -delta));
    if (isAvailable(earlier)) return earlier;
    const later = spinitronByDate.get(shiftIsoDate(episodeDate, delta));
    if (isAvailable(later)) return later;
  }
  return null;
}

export function decodeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\u202f|\u00a0/g, ' ');
}

function toIsoDate(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseDateFromText(text) {
  if (!text) return null;
  const cleaned = text.replace(/[-_]/g, ' ');
  const m1 = cleaned.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|occ?t(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i);
  if (m1) {
    const month = MONTHS[m1[1].toLowerCase()];
    const day = Number(m1[2]);
    const year = Number(m1[3]);
    if (month && day >= 1 && day <= 31) return toIsoDate(year, month, day);
  }
  const m2 = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m2) {
    const month = Number(m2[2]);
    const day = Number(m2[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return `${m2[1]}-${m2[2]}-${m2[3]}`;
  }
  const m3 = text.match(/\b(20\d{2})(\d{2})(\d{2})\b/);
  if (m3) {
    const month = Number(m3[2]);
    const day = Number(m3[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return `${m3[1]}-${m3[2]}-${m3[3]}`;
  }
  return null;
}

export async function fetchMixcloudEpisodes(options = {}) {
  const { maxPages = 3, knownSlugs = null } = typeof options === 'number'
    ? { maxPages: options }
    : options;
  const items = [];
  let url = MIXCLOUD_API;
  for (let page = 0; page < maxPages && url; page++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'tiny-morning-player/1.0' } });
    if (!res.ok) throw new Error(`Mixcloud API error: ${res.status}`);
    const json = await res.json();
    let sawKnown = false;
    if (Array.isArray(json.data)) {
      for (const ep of json.data) {
        if (knownSlugs && knownSlugs.has(ep.slug)) {
          sawKnown = true;
        }
        const date = parseDateFromText(ep.name) || parseDateFromText(ep.slug) || isoDateInTimeZone(ep.created_time);
        items.push({
          mixcloudKey: ep.key,
          mixcloudUrl: ep.url,
          name: ep.name,
          slug: ep.slug,
          date,
          audioLength: ep.audio_length || 0,
          picture: ep.pictures?.large || ep.pictures?.medium || null,
          createdTime: ep.created_time,
        });
      }
    }
    if (sawKnown) break;
    url = json.paging?.next || null;
  }
  return items;
}

export async function fetchSpinitronEpisodes(options = {}) {
  const { maxPages = 3, stopBeforeDate = null } = typeof options === 'number'
    ? { maxPages: options }
    : options;
  const byId = new Map();
  for (let page = 1; page <= maxPages; page++) {
    const url = page === 1 ? SPINITRON_SHOW_URL : `${SPINITRON_SHOW_URL}&page=${page}`;
    const res = await fetch(url, { headers: { 'User-Agent': 'tiny-morning-player/1.0' } });
    if (!res.ok) break;
    const html = await res.text();
    const blockRe = /href="\/WOWD\/pl\/(\d+)\/[^"]*"[\s\S]{0,600}?\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})/gi;
    let match;
    let foundOnPage = 0;
    let minDateOnPage = null;
    while ((match = blockRe.exec(html)) !== null) {
      const playlistId = match[1];
      const date = parseDateFromText(match[2]);
      if (playlistId && date && !byId.has(playlistId)) {
        byId.set(playlistId, {
          spinitronId: playlistId,
          spinitronUrl: `${SPINITRON_PL_BASE}${playlistId}/My-Tiny-Morning-Show`,
          date,
        });
        foundOnPage++;
        if (!minDateOnPage || date < minDateOnPage) {
          minDateOnPage = date;
        }
      }
    }
    if (foundOnPage === 0) break;
    if (stopBeforeDate && minDateOnPage && minDateOnPage <= stopBeforeDate) break;
  }
  return Array.from(byId.values());
}

export async function getEpisodes(forceRefresh = false, store = null) {
  const now = Date.now();
  if (!forceRefresh && cache.episodes.data && cache.episodes.expiresAt > now) {
    return cache.episodes.data;
  }

  if (!forceRefresh && store) {
    const syncedAt = await store.getEpisodesSyncedAt();
    if (syncedAt && syncedAt + EPISODES_TTL_MS > now) {
      const archived = await store.getEpisodes();
      if (archived.length > 0) {
        cache.episodes = { data: archived, expiresAt: syncedAt + EPISODES_TTL_MS };
        return archived;
      }
    }
  }

  try {
    const [mixcloud, spinitron] = await Promise.all([
      fetchMixcloudEpisodes(3),
      fetchSpinitronEpisodes(3),
    ]);

    const spinitronByDate = new Map();
    for (const sp of spinitron) {
      if (sp.date && !spinitronByDate.has(sp.date)) {
        spinitronByDate.set(sp.date, sp);
      }
    }

    const usedIds = new Set();
    for (const mc of mixcloud) {
      const exact = mc.date ? spinitronByDate.get(mc.date) : null;
      if (exact) usedIds.add(exact.spinitronId);
    }

    const matched = mixcloud.map((mc) => {
      const exact = mc.date ? spinitronByDate.get(mc.date) : null;
      const sp = exact || matchSpinitronEpisode(mc.date, spinitronByDate, { usedIds });
      if (sp) usedIds.add(sp.spinitronId);
      return {
        ...mc,
        spinitronId: sp?.spinitronId || null,
        spinitronUrl: sp?.spinitronUrl || null,
      };
    });

    if (store) {
      await store.saveEpisodes(matched, now);
      const archived = await store.getEpisodes();
      cache.episodes = { data: archived, expiresAt: now + EPISODES_TTL_MS };
      return archived;
    }

    cache.episodes = { data: matched, expiresAt: now + EPISODES_TTL_MS };
    return matched;
  } catch (err) {
    if (store) {
      const archived = await store.getEpisodes();
      if (archived.length > 0) {
        cache.episodes = { data: archived, expiresAt: now + FALLBACK_TTL_MS };
        return archived;
      }
    }
    throw err;
  }
}

export function parseTimeToMinutes(timeStr) {
  const cleaned = decodeHtml(timeStr).trim();
  const m = cleaned.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = Number(m[2]);
  const period = m[3].toUpperCase();
  if (period === 'PM' && hours !== 12) hours += 12;
  if (period === 'AM' && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

export function getTracklist(playlistId) {
  return getTracklistInternal(playlistId);
}

async function getTracklistInternal(playlistId) {
  if (!/^\d+$/.test(String(playlistId))) {
    throw new Error('Invalid playlist ID');
  }

  const now = Date.now();
  const cached = cache.tracks.get(playlistId);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const url = `${SPINITRON_PL_BASE}${playlistId}/My-Tiny-Morning-Show`;
  const res = await fetch(url, { headers: { 'User-Agent': 'tiny-morning-player/1.0' } });
  if (!res.ok) throw new Error(`Spinitron error: ${res.status}`);
  const html = await res.text();

  const startMatch = html.match(/(\d{1,2}:\d{2}\s*(?:AM|PM))\s*[–-]\s*(\d{1,2}:\d{2}\s*(?:AM|PM))/i);
  let showStartMinutes = startMatch ? parseTimeToMinutes(startMatch[1]) : null;

  const descMatch = html.match(/<div class="description">([\s\S]*?)<\/div>/i);
  const description = descMatch
    ? decodeHtml(descMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
    : '';

  const tracks = [];
  const rowRe = /<tr[^>]*class="[^"]*spin-item[^"]*"[^>]*data-spin="([^"]*)"[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;
  while ((rowMatch = rowRe.exec(html)) !== null) {
    let spinData = {};
    try {
      spinData = JSON.parse(decodeHtml(rowMatch[1]));
    } catch {
      continue;
    }

    const rowHtml = rowMatch[2];
    const timeMatch = rowHtml.match(/<td class="spin-time"[^>]*>[\s\S]*?(\d{1,2}:\d{2}[\s\u202f\u00a0]*(?:AM|PM))/i);
    const timeLabel = timeMatch ? decodeHtml(timeMatch[1]).replace(/\s+/g, ' ').trim() : '';
    const spinMinutes = parseTimeToMinutes(timeLabel);
    if (showStartMinutes === null && spinMinutes !== null) {
      showStartMinutes = spinMinutes;
    }

    let offsetSeconds = 0;
    if (spinMinutes !== null && showStartMinutes !== null) {
      let diff = spinMinutes - showStartMinutes;
      if (diff < -60) diff += 24 * 60;
      offsetSeconds = Math.max(0, diff * 60);
    }

    const artMatch = rowHtml.match(/<td class="spin-art">[\s\S]*?<img[^>]+src="([^"]+)"/i);
    const artwork = artMatch ? artMatch[1] : null;

    tracks.push({
      artist: spinData.a || '',
      song: spinData.s || '',
      album: spinData.r || '',
      time: timeLabel,
      offsetSeconds,
      artwork,
    });
  }

  const result = {
    playlistId,
    spinitronUrl: url,
    description,
    tracks,
  };

  cache.tracks.set(playlistId, { data: result, expiresAt: now + TRACKS_TTL_MS });
  return result;
}

export function normalizeMatchKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function normalizeBaseSongKey(str) {
  const stripped = String(str || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(?:feat|ft)\.?\s+.+$/i, ' ');
  return normalizeMatchKey(stripped);
}

function normalizeTrackOffsets(tracks, audioLength = 0) {
  const maxAudio = Number(audioLength) > 0 ? Math.floor(Number(audioLength)) : 0;
  const result = tracks.map((t) => ({
    ...t,
    offsetSeconds: Math.max(0, Math.floor(Number(t.offsetSeconds) || 0)),
  }));

  if (maxAudio > 0) {
    for (const t of result) {
      if (t.offsetSeconds > maxAudio) t.offsetSeconds = maxAudio;
    }
  }

  let maxOffset = 0;
  for (let i = 0; i < result.length; i++) {
    if (result[i].offsetSeconds < maxOffset) {
      result[i].offsetSeconds = maxOffset;
    } else {
      maxOffset = result[i].offsetSeconds;
    }
  }

  const hasPositive = result.some((t) => t.offsetSeconds > 0);
  if (hasPositive) {
    for (let i = 1; i < result.length; i++) {
      if (result[i].offsetSeconds === 0) {
        const nextPositive = result.slice(i + 1).find((t) => t.offsetSeconds > 0)?.offsetSeconds;
        result[i].offsetSeconds = nextPositive ? Math.min(nextPositive, result[i - 1].offsetSeconds || 1) : 1;
      }
    }
  }

  return result;
}

const MIXCLOUD_TRACKS_QUERY = `
  query EpisodeTracks($username: String!, $slug: String!) {
    cloudcastLookup(lookup: { username: $username, slug: $slug }) {
      name
      description
      audioLength
      sections {
        __typename
        ... on TrackSection {
          startSeconds
          artistName
          songName
        }
      }
    }
  }
`;

export async function getMixcloudTracklist(slug) {
  if (!/^[a-z0-9-]+$/i.test(String(slug))) {
    throw new Error('Invalid Mixcloud slug');
  }

  const now = Date.now();
  const cached = cache.mixcloudTracks.get(slug);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const res = await fetch(MIXCLOUD_GRAPHQL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'tiny-morning-player/1.0',
    },
    body: JSON.stringify({
      query: MIXCLOUD_TRACKS_QUERY,
      variables: { username: MIXCLOUD_USER, slug },
    }),
  });
  if (!res.ok) throw new Error(`Mixcloud GraphQL error: ${res.status}`);

  const json = await res.json();
  const cloudcast = json?.data?.cloudcastLookup;
  if (!cloudcast) {
    throw new Error('Episode not found on Mixcloud');
  }

  const tracks = (cloudcast.sections || [])
    .filter((s) => s.__typename === 'TrackSection' && (s.songName || s.artistName))
    .map((s) => ({
      artist: s.artistName || '',
      song: s.songName || '',
      album: '',
      time: '',
      offsetSeconds: Math.max(0, Number(s.startSeconds) || 0),
      artwork: null,
    }));

  const result = {
    slug,
    description: (cloudcast.description || '').trim(),
    audioLength: cloudcast.audioLength || 0,
    tracks,
  };

  cache.mixcloudTracks.set(slug, { data: result, expiresAt: now + TRACKS_TTL_MS });
  return result;
}

function stripArchivedMeta(archived) {
  return {
    source: archived.source,
    slug: archived.slug,
    spinitronId: archived.spinitronId,
    spinitronUrl: archived.spinitronUrl,
    description: archived.description,
    tracks: archived.tracks,
  };
}

export async function fetchEpisodeTracks(slug, spinitronId = null) {
  const validSpinitronId = spinitronId && /^\d+$/.test(String(spinitronId)) ? String(spinitronId) : null;
  const [mcResult, spResult] = await Promise.all([
    getMixcloudTracklist(slug).catch(() => null),
    validSpinitronId
      ? getTracklist(validSpinitronId).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (!mcResult) {
    throw new Error('Failed to load tracklist from Mixcloud');
  }

  const spBySong = new Map();
  const spByBaseSong = new Map();
  const spTracks = spResult?.tracks || [];
  for (const t of spTracks) {
    const key = normalizeMatchKey(t.song);
    if (key && !spBySong.has(key)) spBySong.set(key, t);
    const baseKey = normalizeBaseSongKey(t.song);
    if (baseKey && !spByBaseSong.has(baseKey)) spByBaseSong.set(baseKey, t);
  }

  if (mcResult.tracks.length === 0 && spTracks.length > 0) {
    return {
      source: 'spinitron',
      slug,
      spinitronId: spResult.playlistId,
      spinitronUrl: spResult.spinitronUrl,
      description: mcResult.description || spResult.description || '',
      tracks: normalizeTrackOffsets(spTracks, mcResult.audioLength),
    };
  }

  const mcHasPositiveOffsets = mcResult.tracks.some((t) => (Number(t.offsetSeconds) || 0) > 0);
  const spHasPositiveOffsets = spTracks.some((t) => (Number(t.offsetSeconds) || 0) > 0);
  const useSpinitronTimestamps = mcResult.tracks.length > 1 && !mcHasPositiveOffsets && spHasPositiveOffsets;
  const sameLength = mcResult.tracks.length === spTracks.length;

  let tracks = mcResult.tracks.map((t, idx) => {
    const spMatch = spBySong.get(normalizeMatchKey(t.song))
      || spByBaseSong.get(normalizeBaseSongKey(t.song))
      || (useSpinitronTimestamps && sameLength ? spTracks[idx] : null);
    return {
      ...t,
      offsetSeconds: useSpinitronTimestamps && spMatch ? spMatch.offsetSeconds : t.offsetSeconds,
      album: spMatch?.album || t.album,
      artwork: spMatch?.artwork || t.artwork,
    };
  });

  if (useSpinitronTimestamps || (mcResult.audioLength > 0 && tracks.some((t) => t.offsetSeconds > mcResult.audioLength))) {
    tracks = normalizeTrackOffsets(tracks, mcResult.audioLength);
  }

  return {
    source: spResult ? 'mixcloud+spinitron' : 'mixcloud',
    slug,
    spinitronId: spResult?.playlistId || null,
    spinitronUrl: spResult?.spinitronUrl || null,
    description: mcResult.description || spResult?.description || '',
    tracks,
  };
}

export async function getEpisodeTracks(slug, spinitronId = null, store = null) {
  const now = Date.now();
  const validSpinitronId = spinitronId && /^\d+$/.test(String(spinitronId)) ? String(spinitronId) : null;
  let archived = null;

  if (store) {
    archived = await store.getEpisodeTracks(slug);
    if (archived) {
      const needsSpinitronEnrichment = validSpinitronId && !archived.spinitronId && archived.source === 'mixcloud';
      const ttl = archived.tracks.length > 0 && archived.source === 'mixcloud+spinitron'
        ? COMPLETE_TRACKS_TTL_MS
        : TRACKS_TTL_MS;
      if (!needsSpinitronEnrichment && archived.fetchedAt + ttl > now) {
        return stripArchivedMeta(archived);
      }
    }
  }

  let result;
  try {
    result = await fetchEpisodeTracks(slug, validSpinitronId);
  } catch (err) {
    if (archived) {
      return stripArchivedMeta(archived);
    }
    throw err;
  }

  if (store) {
    await store.saveEpisodeTracks(slug, result, now);
    if (result.tracks.length === 0 && archived && archived.tracks.length > 0) {
      return stripArchivedMeta(archived);
    }
  }

  return result;
}
