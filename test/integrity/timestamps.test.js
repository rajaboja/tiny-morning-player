import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { resolveDbConfig } from '../../lib/db.js';
import { auditTracklistTimestamps } from '../../lib/timestamp-validation.js';

function formatTrackLabel(item) {
  return item.artist && item.song ? `${item.artist} — ${item.song}` : item.song || item.artist || '(untitled)';
}

function formatLines(items, formatter) {
  return items.map((item) => `  - ${formatter(item)}`).join('\n');
}

describe('database track timestamp integrity', () => {
  let client;
  let report;

  before(async () => {
    client = createClient(resolveDbConfig());
    const [episodesRes, tracksRes] = await Promise.all([
      client.execute('SELECT slug, date, name, audio_length FROM episodes ORDER BY date DESC, created_time DESC'),
      client.execute('SELECT episode_slug, position, artist, song, offset_seconds FROM tracks ORDER BY episode_slug, position ASC'),
    ]);

    const episodes = episodesRes.rows.map((row) => ({
      slug: row.slug,
      date: row.date || null,
      name: row.name || '',
      audioLength: Number(row.audio_length) || 0,
    }));

    const tracksBySlug = new Map();
    for (const row of tracksRes.rows) {
      let list = tracksBySlug.get(row.episode_slug);
      if (!list) {
        list = [];
        tracksBySlug.set(row.episode_slug, list);
      }
      list.push({
        position: Number(row.position),
        artist: row.artist || '',
        song: row.song || '',
        offsetSeconds: Number(row.offset_seconds) || 0,
      });
    }

    assert.ok(episodes.length > 0, 'Expected database to contain episodes');
    assert.ok(tracksRes.rows.length > 0, 'Expected database to contain tracks');

    report = auditTracklistTimestamps(episodes, tracksBySlug);
  });

  after(() => {
    client?.close();
  });

  it('has no mid-episode zero timestamps', () => {
    const items = report.midEpisodeZeros;
    assert.equal(
      items.length,
      0,
      `Found ${items.length} mid-episode zero timestamp(s):\n${formatLines(
        items,
        (x) => `${x.date || 'unknown'} ${x.slug} [pos ${x.position}] offset=0s (prev=${x.prevOffsetSeconds}s) ${formatTrackLabel(x)}`,
      )}`,
    );
  });

  it('has no all-zero tracklists', () => {
    const items = report.allZeroTracklists;
    assert.equal(
      items.length,
      0,
      `Found ${items.length} all-zero tracklist(s):\n${formatLines(
        items,
        (x) => `${x.date || 'unknown'} ${x.slug} (${x.trackCount} tracks, all 0s)`,
      )}`,
    );
  });

  it('has monotonically non-decreasing track timestamps', () => {
    const items = report.nonMonotonic;
    assert.equal(
      items.length,
      0,
      `Found ${items.length} non-monotonic track timestamp(s):\n${formatLines(
        items,
        (x) => `${x.date || 'unknown'} ${x.slug} [pos ${x.position}] offset=${x.offsetSeconds}s < max=${x.maxOffsetSeconds}s (prev=${x.prevOffsetSeconds}s) ${formatTrackLabel(x)}`,
      )}`,
    );
  });

  it('has no track timestamps past episode audio_length', () => {
    const items = report.pastAudioLength;
    assert.equal(
      items.length,
      0,
      `Found ${items.length} track timestamp(s) past audio_length:\n${formatLines(
        items,
        (x) => `${x.date || 'unknown'} ${x.slug} [pos ${x.position}] offset=${x.offsetSeconds}s > audio_length=${x.audioLength}s ${formatTrackLabel(x)}`,
      )}`,
    );
  });
});
