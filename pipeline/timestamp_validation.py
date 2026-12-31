def find_episode_timestamp_issues(episode, tracks=None):
    result = {
        "midEpisodeZeros": [],
        "allZeroTracklist": False,
        "nonMonotonic": [],
        "pastAudioLength": [],
    }

    if not isinstance(tracks, list) or len(tracks) == 0:
        return result

    ep = episode or {}
    slug = ep.get("slug") or ""
    date = ep.get("date") or None
    audio_length = int(ep.get("audioLength") or 0)

    offsets = [int(t.get("offsetSeconds") or 0) for t in tracks]
    has_positive_offset = any(off > 0 for off in offsets)

    if len(tracks) > 1 and not has_positive_offset:
        result["allZeroTracklist"] = True

    max_offset = offsets[0]

    for i, track in enumerate(tracks):
        offset_seconds = offsets[i]
        position = track["position"] if "position" in track and track["position"] is not None else i

        if i > 0 and has_positive_offset and offset_seconds == 0:
            result["midEpisodeZeros"].append({
                "slug": slug,
                "date": date,
                "position": position,
                "offsetSeconds": offset_seconds,
                "prevOffsetSeconds": offsets[i - 1],
                "artist": track.get("artist") or "",
                "song": track.get("song") or "",
            })

        if i > 0 and offset_seconds < max_offset:
            result["nonMonotonic"].append({
                "slug": slug,
                "date": date,
                "position": position,
                "offsetSeconds": offset_seconds,
                "prevOffsetSeconds": offsets[i - 1],
                "maxOffsetSeconds": max_offset,
                "artist": track.get("artist") or "",
                "song": track.get("song") or "",
            })

        if audio_length > 0 and offset_seconds > audio_length:
            result["pastAudioLength"].append({
                "slug": slug,
                "date": date,
                "position": position,
                "offsetSeconds": offset_seconds,
                "audioLength": audio_length,
                "artist": track.get("artist") or "",
                "song": track.get("song") or "",
            })

        if offset_seconds > max_offset:
            max_offset = offset_seconds

    return result


def audit_tracklist_timestamps(episodes, tracks_by_slug):
    mid_episode_zeros = []
    all_zero_tracklists = []
    non_monotonic = []
    past_audio_length = []
    episodes_checked = 0
    tracks_checked = 0

    for episode in episodes:
        tracks = (tracks_by_slug or {}).get(episode["slug"]) or []
        if not tracks:
            continue

        episodes_checked += 1
        tracks_checked += len(tracks)

        issues = find_episode_timestamp_issues(episode, tracks)
        if issues["allZeroTracklist"]:
            all_zero_tracklists.append({
                "slug": episode["slug"],
                "date": episode.get("date") or None,
                "name": episode.get("name") or "",
                "trackCount": len(tracks),
            })
        mid_episode_zeros.extend(issues["midEpisodeZeros"])
        non_monotonic.extend(issues["nonMonotonic"])
        past_audio_length.extend(issues["pastAudioLength"])

    return {
        "episodesChecked": episodes_checked,
        "tracksChecked": tracks_checked,
        "midEpisodeZeros": mid_episode_zeros,
        "allZeroTracklists": all_zero_tracklists,
        "nonMonotonic": non_monotonic,
        "pastAudioLength": past_audio_length,
    }
