from datetime import datetime, timezone
import sys
import time

from pipeline.sources import (
    fetch_episode_tracks,
    fetch_mixcloud_episodes,
    fetch_spinitron_episodes,
    match_spinitron_episode,
    shift_iso_date,
)

DAY_MS = 24 * 60 * 60 * 1000
SPINITRON_DATE_WINDOW_DAYS = 3


def _parse_positive_int(val, fallback):
    try:
        n = int(val)
    except (TypeError, ValueError):
        return fallback
    return n if n > 0 else fallback


def parse_sync_args(argv=None):
    args = list(argv) if argv is not None else []
    opts = {
        "full": False,
        "require_remote": False,
        "max_pages": 3,
        "recent_days": 30,
    }
    explicit_max_pages = False

    i = 0
    while i < len(args):
        arg = args[i]
        if arg == "--full":
            opts["full"] = True
        elif arg == "--require-remote":
            opts["require_remote"] = True
        elif arg.startswith("--max-pages="):
            opts["max_pages"] = _parse_positive_int(arg[len("--max-pages="):], opts["max_pages"])
            explicit_max_pages = True
        elif arg == "--max-pages" and i + 1 < len(args):
            i += 1
            opts["max_pages"] = _parse_positive_int(args[i], opts["max_pages"])
            explicit_max_pages = True
        elif arg.startswith("--recent-days="):
            opts["recent_days"] = _parse_positive_int(arg[len("--recent-days="):], opts["recent_days"])
        elif arg == "--recent-days" and i + 1 < len(args):
            i += 1
            opts["recent_days"] = _parse_positive_int(args[i], opts["recent_days"])
        i += 1

    if opts["full"] and not explicit_max_pages:
        opts["max_pages"] = 10

    return opts


def _parse_iso_ms(raw):
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(str(raw))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(dt.timestamp() * 1000)


def _is_recent_episode(episode, now_ms, recent_days):
    if not episode:
        return False
    raw = f"{episode['date']}T00:00:00Z" if episode.get("date") else episode.get("createdTime")
    ts = _parse_iso_ms(raw)
    if ts is None:
        return False
    return (now_ms - ts) <= recent_days * DAY_MS


def should_sync_episode_tracks(episode, track_state, full=False, now=None, recent_days=30):
    now_ms = int(time.time() * 1000) if now is None else int(now)
    if full:
        return True
    if not track_state:
        return True
    if episode.get("spinitronId") and not track_state.get("spinitronId") and track_state.get("source") == "mixcloud":
        return True
    if track_state.get("trackCount") == 0 and _is_recent_episode(episode, now_ms, recent_days):
        return True
    return False


def _has_episode_changes(existing, incoming):
    if not existing:
        return True
    if incoming.get("name") != existing.get("name"):
        return True
    if incoming.get("mixcloudKey") != existing.get("mixcloudKey"):
        return True
    if incoming.get("mixcloudUrl") != existing.get("mixcloudUrl"):
        return True
    if incoming.get("date") and incoming.get("date") != existing.get("date"):
        return True
    if (incoming.get("audioLength") or 0) > 0 and incoming.get("audioLength") != existing.get("audioLength"):
        return True
    if incoming.get("picture") and incoming.get("picture") != existing.get("picture"):
        return True
    if incoming.get("createdTime") and incoming.get("createdTime") != existing.get("createdTime"):
        return True
    if incoming.get("spinitronId") and incoming.get("spinitronId") != existing.get("spinitronId"):
        return True
    if incoming.get("spinitronUrl") and incoming.get("spinitronUrl") != existing.get("spinitronUrl"):
        return True
    return False


def _default_sleep(ms):
    time.sleep(ms / 1000.0)


def _default_warn(msg):
    print(msg, file=sys.stderr)


def sync_database(
    store,
    full=False,
    max_pages=3,
    recent_days=30,
    delay_ms=150,
    now=None,
    warn=None,
    deps=None,
):
    now_ms = int(time.time() * 1000) if now is None else int(now)
    warn_fn = warn if warn is not None else _default_warn
    dep_map = deps or {}

    fetch_mc = dep_map.get("fetch_mixcloud_episodes", fetch_mixcloud_episodes)
    fetch_sp = dep_map.get("fetch_spinitron_episodes", fetch_spinitron_episodes)
    fetch_tracks = dep_map.get("fetch_episode_tracks", fetch_episode_tracks)
    sleep_fn = dep_map.get("sleep", _default_sleep)

    existing_episodes = store.get_episodes()
    existing_by_slug = {ep["slug"]: ep for ep in existing_episodes}
    known_slugs = set(existing_by_slug.keys())

    mixcloud_episodes = fetch_mc(
        max_pages=max_pages,
        known_slugs=None if full else known_slugs,
    )
    mc_by_slug = {ep["slug"]: ep for ep in mixcloud_episodes}

    candidates_needing_spinitron = []
    for ep in mixcloud_episodes:
        prev = existing_by_slug.get(ep["slug"])
        if full or not prev or (not prev.get("spinitronId") and _is_recent_episode(ep, now_ms, recent_days)):
            if ep.get("date"):
                candidates_needing_spinitron.append(ep)
    for prev in existing_episodes:
        if (
            prev["slug"] not in mc_by_slug
            and not prev.get("spinitronId")
            and _is_recent_episode(prev, now_ms, recent_days)
            and prev.get("date")
        ):
            candidates_needing_spinitron.append(prev)

    spinitron_fetched = False
    spinitron_by_date = {}
    if full or len(candidates_needing_spinitron) > 0:
        spinitron_fetched = True
        stop_before_date = None
        if not full:
            earliest_date = None
            for ep in candidates_needing_spinitron:
                if earliest_date is None or ep["date"] < earliest_date:
                    earliest_date = ep["date"]
            if earliest_date:
                stop_before_date = shift_iso_date(earliest_date, -SPINITRON_DATE_WINDOW_DAYS) or earliest_date
        try:
            sp_episodes = fetch_sp(max_pages=max_pages, stop_before_date=stop_before_date)
            for sp in sp_episodes:
                if sp.get("date") and sp["date"] not in spinitron_by_date:
                    spinitron_by_date[sp["date"]] = sp
        except Exception as err:
            warn_fn(f"Spinitron episode index fetch failed: {err}")

    episodes_to_save = []
    new_episodes = 0
    updated_episodes = 0

    used_spinitron_ids = set()
    for prev in existing_episodes:
        if prev.get("spinitronId"):
            used_spinitron_ids.add(prev["spinitronId"])
    for mc in mixcloud_episodes:
        exact = spinitron_by_date.get(mc["date"]) if mc.get("date") else None
        if exact:
            used_spinitron_ids.add(exact["spinitronId"])

    for mc in mixcloud_episodes:
        prev = existing_by_slug.get(mc["slug"])
        sp = None
        if mc.get("date"):
            exact = spinitron_by_date.get(mc["date"])
            if exact and (not prev or not prev.get("spinitronId") or prev["spinitronId"] == exact["spinitronId"]):
                sp = exact
            elif not prev or not prev.get("spinitronId"):
                sp = match_spinitron_episode(
                    mc["date"],
                    spinitron_by_date,
                    max_days_diff=SPINITRON_DATE_WINDOW_DAYS,
                    used_ids=used_spinitron_ids,
                )
            if sp:
                used_spinitron_ids.add(sp["spinitronId"])
        merged = {
            **mc,
            "spinitronId": (sp["spinitronId"] if sp else None) or (prev["spinitronId"] if prev else None) or None,
            "spinitronUrl": (sp["spinitronUrl"] if sp else None) or (prev["spinitronUrl"] if prev else None) or None,
        }
        if not prev:
            new_episodes += 1
            episodes_to_save.append(merged)
        elif full or _has_episode_changes(prev, merged):
            updated_episodes += 1
            episodes_to_save.append(merged)

    for prev in existing_episodes:
        if prev["slug"] in mc_by_slug or prev.get("spinitronId") or not prev.get("date"):
            continue
        sp = match_spinitron_episode(
            prev["date"],
            spinitron_by_date,
            max_days_diff=SPINITRON_DATE_WINDOW_DAYS,
            used_ids=used_spinitron_ids,
        )
        if sp:
            used_spinitron_ids.add(sp["spinitronId"])
            updated_episodes += 1
            episodes_to_save.append({
                **prev,
                "spinitronId": sp["spinitronId"],
                "spinitronUrl": sp["spinitronUrl"],
            })

    store.save_episodes(episodes_to_save, now_ms)

    all_episodes = store.get_episodes()
    track_states = store.get_tracklist_sync_states()
    to_fetch = [
        ep
        for ep in all_episodes
        if should_sync_episode_tracks(ep, track_states.get(ep["slug"]), full=full, now=now_ms, recent_days=recent_days)
    ]

    tracks_fetched = 0
    errors = []

    for i, ep in enumerate(to_fetch):
        if i > 0 and delay_ms > 0:
            sleep_fn(delay_ms)
        try:
            payload = fetch_tracks(ep["slug"], ep.get("spinitronId"))
            store.save_episode_tracks(ep["slug"], payload, now_ms)
            tracks_fetched += 1
        except Exception as err:
            errors.append({"slug": ep["slug"], "message": str(err)})
            warn_fn(f"Failed to sync tracklist for {ep['slug']}: {err}")

    return {
        "mode": "full" if full else "incremental",
        "episodesSeen": len(mixcloud_episodes),
        "newEpisodes": new_episodes,
        "updatedEpisodes": updated_episodes,
        "spinitronFetched": spinitron_fetched,
        "tracksAttempted": len(to_fetch),
        "tracksFetched": tracks_fetched,
        "tracksSkipped": len(all_episodes) - len(to_fetch),
        "errors": errors,
    }
