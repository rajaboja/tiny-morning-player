import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  findEpisodeTimestampIssues,
  auditTracklistTimestamps,
} from '../lib/timestamp-validation.js';

describe('findEpisodeTimestampIssues', () => {
  const episode = {
    slug: 'ep-valid',
    date: '2026-03-18',
    name: 'Valid Show',
    audioLength: 3600,
  };

  it('passes valid monotonically increasing timestamps within audioLength', () => {
    const issues = findEpisodeTimestampIssues(episode, [
      { position: 0, artist: 'A', song: 'Intro', offsetSeconds: 0 },
      { position: 1, artist: 'B', song: 'Second', offsetSeconds: 300 },
      { position: 2, artist: 'C', song: 'Third', offsetSeconds: 3600 },
    ]);

    assert.equal(issues.allZeroTracklist, false);
    assert.deepEqual(issues.midEpisodeZeros, []);
    assert.deepEqual(issues.nonMonotonic, []);
    assert.deepEqual(issues.pastAudioLength, []);
  });

  it('allows empty tracklists and single-track episodes starting at 0', () => {
    assert.deepEqual(findEpisodeTimestampIssues(episode, []), {
      midEpisodeZeros: [],
      allZeroTracklist: false,
      nonMonotonic: [],
      pastAudioLength: [],
    });

    const single = findEpisodeTimestampIssues(episode, [
      { position: 0, artist: 'A', song: 'Only Song', offsetSeconds: 0 },
    ]);
    assert.equal(single.allZeroTracklist, false);
    assert.deepEqual(single.midEpisodeZeros, []);
    assert.deepEqual(single.nonMonotonic, []);
    assert.deepEqual(single.pastAudioLength, []);
  });

  it('flags mid-episode zero timestamps and consecutive zero drops', () => {
    const issues = findEpisodeTimestampIssues(episode, [
      { position: 0, artist: 'A', song: 'Start', offsetSeconds: 0 },
      { position: 1, artist: 'B', song: 'Zero After Zero', offsetSeconds: 0 },
      { position: 2, artist: 'C', song: 'Valid Mid', offsetSeconds: 300 },
      { position: 3, artist: 'D', song: 'Drop One', offsetSeconds: 0 },
      { position: 4, artist: 'E', song: 'Drop Two', offsetSeconds: 0 },
      { position: 5, artist: 'F', song: 'Resumed', offsetSeconds: 1080 },
    ]);

    assert.equal(issues.allZeroTracklist, false);
    assert.deepEqual(
      issues.midEpisodeZeros.map((x) => x.position),
      [1, 3, 4],
    );
    assert.deepEqual(
      issues.nonMonotonic.map((x) => ({
        position: x.position,
        offsetSeconds: x.offsetSeconds,
        maxOffsetSeconds: x.maxOffsetSeconds,
      })),
      [
        { position: 3, offsetSeconds: 0, maxOffsetSeconds: 300 },
        { position: 4, offsetSeconds: 0, maxOffsetSeconds: 300 },
      ],
    );
  });

  it('flags all-zero multi-track episodes without duplicating them as mid-episode zeros', () => {
    const issues = findEpisodeTimestampIssues(episode, [
      { position: 0, artist: 'A', song: 'One', offsetSeconds: 0 },
      { position: 1, artist: 'B', song: 'Two', offsetSeconds: 0 },
      { position: 2, artist: 'C', song: 'Three', offsetSeconds: 0 },
    ]);

    assert.equal(issues.allZeroTracklist, true);
    assert.deepEqual(issues.midEpisodeZeros, []);
    assert.deepEqual(issues.nonMonotonic, []);
  });

  it('flags non-zero regressions in track timestamp order', () => {
    const issues = findEpisodeTimestampIssues(episode, [
      { position: 0, artist: 'A', song: 'One', offsetSeconds: 120 },
      { position: 1, artist: 'B', song: 'Two', offsetSeconds: 600 },
      { position: 2, artist: 'C', song: 'Out Of Order', offsetSeconds: 450 },
      { position: 3, artist: 'D', song: 'Still Behind', offsetSeconds: 500 },
      { position: 4, artist: 'E', song: 'Back On Track', offsetSeconds: 900 },
    ]);

    assert.deepEqual(
      issues.nonMonotonic.map((x) => ({
        position: x.position,
        offsetSeconds: x.offsetSeconds,
        prevOffsetSeconds: x.prevOffsetSeconds,
        maxOffsetSeconds: x.maxOffsetSeconds,
      })),
      [
        { position: 2, offsetSeconds: 450, prevOffsetSeconds: 600, maxOffsetSeconds: 600 },
        { position: 3, offsetSeconds: 500, prevOffsetSeconds: 450, maxOffsetSeconds: 600 },
      ],
    );
  });

  it('flags timestamps past audioLength and skips the check when audioLength is 0', () => {
    const issues = findEpisodeTimestampIssues(episode, [
      { position: 0, artist: 'A', song: 'One', offsetSeconds: 0 },
      { position: 1, artist: 'B', song: 'Over', offsetSeconds: 3601 },
    ]);
    assert.deepEqual(issues.pastAudioLength, [
      {
        slug: 'ep-valid',
        date: '2026-03-18',
        position: 1,
        offsetSeconds: 3601,
        audioLength: 3600,
        artist: 'B',
        song: 'Over',
      },
    ]);

    const unknownLength = findEpisodeTimestampIssues(
      { ...episode, audioLength: 0 },
      [
        { position: 0, artist: 'A', song: 'One', offsetSeconds: 0 },
        { position: 1, artist: 'B', song: 'High', offsetSeconds: 9999 },
      ],
    );
    assert.deepEqual(unknownLength.pastAudioLength, []);
  });
});

describe('auditTracklistTimestamps', () => {
  it('aggregates all four issue categories across episodes and skips empty tracklists', () => {
    const episodes = [
      { slug: 'ep-clean', date: '2026-04-01', name: 'Clean', audioLength: 3600 },
      { slug: 'ep-empty', date: '2026-03-25', name: 'Empty', audioLength: 3600 },
      { slug: 'ep-all-zero', date: '2026-03-18', name: 'All Zero', audioLength: 3600 },
      { slug: 'ep-broken', date: '2026-03-11', name: 'Broken', audioLength: 1000 },
    ];

    const tracksBySlug = new Map([
      [
        'ep-clean',
        [
          { position: 0, artist: 'A', song: 'S1', offsetSeconds: 0 },
          { position: 1, artist: 'B', song: 'S2', offsetSeconds: 200 },
        ],
      ],
      [
        'ep-all-zero',
        [
          { position: 0, artist: 'A', song: 'Z1', offsetSeconds: 0 },
          { position: 1, artist: 'B', song: 'Z2', offsetSeconds: 0 },
        ],
      ],
      [
        'ep-broken',
        [
          { position: 0, artist: 'A', song: 'Start', offsetSeconds: 100 },
          { position: 1, artist: 'B', song: 'Zero Mid', offsetSeconds: 0 },
          { position: 2, artist: 'C', song: 'Too Late', offsetSeconds: 1200 },
        ],
      ],
    ]);

    const report = auditTracklistTimestamps(episodes, tracksBySlug);

    assert.equal(report.episodesChecked, 3);
    assert.equal(report.tracksChecked, 7);
    assert.equal(report.allZeroTracklists.length, 1);
    assert.equal(report.allZeroTracklists[0].slug, 'ep-all-zero');
    assert.equal(report.allZeroTracklists[0].trackCount, 2);
    assert.equal(report.midEpisodeZeros.length, 1);
    assert.equal(report.midEpisodeZeros[0].song, 'Zero Mid');
    assert.equal(report.nonMonotonic.length, 1);
    assert.equal(report.nonMonotonic[0].song, 'Zero Mid');
    assert.equal(report.pastAudioLength.length, 1);
    assert.equal(report.pastAudioLength[0].song, 'Too Late');
  });
});
