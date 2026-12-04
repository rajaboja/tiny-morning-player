export function findEpisodeTimestampIssues(episode, tracks = []) {
  const result = {
    midEpisodeZeros: [],
    allZeroTracklist: false,
    nonMonotonic: [],
    pastAudioLength: [],
  };

  if (!Array.isArray(tracks) || tracks.length === 0) {
    return result;
  }

  const slug = episode?.slug || '';
  const date = episode?.date || null;
  const audioLength = Number(episode?.audioLength) || 0;

  const offsets = tracks.map((t) => Number(t.offsetSeconds) || 0);
  const hasPositiveOffset = offsets.some((off) => off > 0);

  if (tracks.length > 1 && !hasPositiveOffset) {
    result.allZeroTracklist = true;
  }

  let maxOffset = offsets[0];

  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    const offsetSeconds = offsets[i];
    const position = track.position ?? i;

    if (i > 0 && hasPositiveOffset && offsetSeconds === 0) {
      result.midEpisodeZeros.push({
        slug,
        date,
        position,
        offsetSeconds,
        prevOffsetSeconds: offsets[i - 1],
        artist: track.artist || '',
        song: track.song || '',
      });
    }

    if (i > 0 && offsetSeconds < maxOffset) {
      result.nonMonotonic.push({
        slug,
        date,
        position,
        offsetSeconds,
        prevOffsetSeconds: offsets[i - 1],
        maxOffsetSeconds: maxOffset,
        artist: track.artist || '',
        song: track.song || '',
      });
    }

    if (audioLength > 0 && offsetSeconds > audioLength) {
      result.pastAudioLength.push({
        slug,
        date,
        position,
        offsetSeconds,
        audioLength,
        artist: track.artist || '',
        song: track.song || '',
      });
    }

    if (offsetSeconds > maxOffset) {
      maxOffset = offsetSeconds;
    }
  }

  return result;
}

export function auditTracklistTimestamps(episodes, tracksBySlug) {
  const midEpisodeZeros = [];
  const allZeroTracklists = [];
  const nonMonotonic = [];
  const pastAudioLength = [];
  let episodesChecked = 0;
  let tracksChecked = 0;

  for (const episode of episodes) {
    const tracks = tracksBySlug instanceof Map
      ? tracksBySlug.get(episode.slug) || []
      : tracksBySlug?.[episode.slug] || [];
    if (!tracks.length) continue;

    episodesChecked++;
    tracksChecked += tracks.length;

    const issues = findEpisodeTimestampIssues(episode, tracks);
    if (issues.allZeroTracklist) {
      allZeroTracklists.push({
        slug: episode.slug,
        date: episode.date || null,
        name: episode.name || '',
        trackCount: tracks.length,
      });
    }
    midEpisodeZeros.push(...issues.midEpisodeZeros);
    nonMonotonic.push(...issues.nonMonotonic);
    pastAudioLength.push(...issues.pastAudioLength);
  }

  return {
    episodesChecked,
    tracksChecked,
    midEpisodeZeros,
    allZeroTracklists,
    nonMonotonic,
    pastAudioLength,
  };
}
