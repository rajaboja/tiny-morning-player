from datetime import date, datetime, timedelta, timezone
import html
import json
import math
import re
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

MIXCLOUD_USER = "bob-boilen"
MIXCLOUD_API = f"https://api.mixcloud.com/{MIXCLOUD_USER}/cloudcasts/?limit=50"
MIXCLOUD_GRAPHQL = "https://app.mixcloud.com/graphql"
SPINITRON_SHOW_URL = "https://spinitron.com/WOWD/show/256073/My-Tiny-Morning-Show?bodyclass=wowd-schedule"
SPINITRON_PL_BASE = "https://spinitron.com/WOWD/pl/"
USER_AGENT = "tiny-morning-player/1.0"
SHOW_TIME_ZONE = "America/New_York"

MONTHS = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10, "occt": 10, "occtober": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}

_ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
_DATE_TEXT_RE = re.compile(
    r"\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|"
    r"aug(?:ust)?|sep(?:t(?:ember)?)?|occ?t(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
    r"\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b",
    re.IGNORECASE,
)
_DATE_ISO_INLINE_RE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_DATE_COMPACT_RE = re.compile(r"\b(20\d{2})(\d{2})(\d{2})\b")
_SPINITRON_BLOCK_RE = re.compile(
    r'href="/WOWD/pl/(\d+)/[^"]*"[\s\S]{0,600}?\b'
    r"((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})",
    re.IGNORECASE,
)
_TIME_RE = re.compile(r"(\d{1,2}):(\d{2})\s*(AM|PM)", re.IGNORECASE)
_SHOW_START_RE = re.compile(
    r"(\d{1,2}:\d{2}\s*(?:AM|PM))\s*[–-]\s*(\d{1,2}:\d{2}\s*(?:AM|PM))",
    re.IGNORECASE,
)
_DESC_RE = re.compile(r'<div class="description">([\s\S]*?)</div>', re.IGNORECASE)
_SPIN_ROW_RE = re.compile(
    r'<tr[^>]*class="[^"]*spin-item[^"]*"[^>]*data-spin="([^"]*)"[^>]*>([\s\S]*?)</tr>',
    re.IGNORECASE,
)
_SPIN_TIME_RE = re.compile(
    r'<td class="spin-time"[^>]*>[\s\S]*?(\d{1,2}:\d{2}[\s\u202f\u00a0]*(?:AM|PM))',
    re.IGNORECASE,
)
_SPIN_ART_RE = re.compile(
    r'<td class="spin-art">[\s\S]*?<img[^>]+src="([^"]+)"',
    re.IGNORECASE,
)
_SLUG_RE = re.compile(r"^[a-z0-9-]+$", re.IGNORECASE)
_DIGITS_RE = re.compile(r"^\d+$")
_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")
_PARENS_RE = re.compile(r"\([^)]*\)")
_BRACKETS_RE = re.compile(r"\[[^\]]*\]")
_FEAT_RE = re.compile(r"\b(?:feat|ft)\.?\s+.+$", re.IGNORECASE)

MIXCLOUD_TRACKS_QUERY = """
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
"""


def _http_fetch(url, method="GET", headers=None, body=None, timeout=30, urlopen=None):
    opener = urlopen or urllib.request.urlopen
    req_headers = {"User-Agent": USER_AGENT}
    if headers:
        req_headers.update(headers)
    data = body.encode("utf-8") if isinstance(body, str) else body
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with opener(req, timeout=timeout) as resp:
            status = getattr(resp, "status", 200)
            text = resp.read().decode("utf-8", errors="replace")
            return status, text
    except urllib.error.HTTPError as err:
        text = err.read().decode("utf-8", errors="replace") if err.fp else ""
        return err.code, text


def iso_date_in_time_zone(iso_timestamp, time_zone=SHOW_TIME_ZONE):
    if not iso_timestamp:
        return None
    try:
        dt = datetime.fromisoformat(str(iso_timestamp))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    formatted = dt.astimezone(ZoneInfo(time_zone)).strftime("%Y-%m-%d")
    return formatted if _ISO_DATE_RE.match(formatted) else None


def shift_iso_date(iso_date, delta_days):
    match = _ISO_DATE_RE.match(str(iso_date or ""))
    if not match:
        return None
    shifted = date(int(match.group(1)), int(match.group(2)), int(match.group(3))) + timedelta(days=delta_days)
    return shifted.isoformat()


def match_spinitron_episode(episode_date, spinitron_by_date, max_days_diff=3, used_ids=None):
    if not episode_date or not spinitron_by_date:
        return None

    def is_available(sp):
        return bool(sp) and (used_ids is None or sp["spinitronId"] not in used_ids)

    exact = spinitron_by_date.get(episode_date)
    if is_available(exact):
        return exact

    for delta in range(1, max_days_diff + 1):
        earlier = spinitron_by_date.get(shift_iso_date(episode_date, -delta))
        if is_available(earlier):
            return earlier
        later = spinitron_by_date.get(shift_iso_date(episode_date, delta))
        if is_available(later):
            return later
    return None


def decode_html(text):
    if not text:
        return ""
    return html.unescape(str(text)).replace("\u202f", " ").replace("\u00a0", " ")


def _to_iso_date(year, month, day):
    return f"{year}-{month:02d}-{day:02d}"


def parse_date_from_text(text):
    if not text:
        return None
    cleaned = re.sub(r"[-_]", " ", str(text))
    m1 = _DATE_TEXT_RE.search(cleaned)
    if m1:
        month = MONTHS.get(m1.group(1).lower())
        day = int(m1.group(2))
        year = int(m1.group(3))
        if month and 1 <= day <= 31:
            return _to_iso_date(year, month, day)
    m2 = _DATE_ISO_INLINE_RE.search(str(text))
    if m2:
        month = int(m2.group(2))
        day = int(m2.group(3))
        if 1 <= month <= 12 and 1 <= day <= 31:
            return f"{m2.group(1)}-{m2.group(2)}-{m2.group(3)}"
    m3 = _DATE_COMPACT_RE.search(str(text))
    if m3:
        month = int(m3.group(2))
        day = int(m3.group(3))
        if 1 <= month <= 12 and 1 <= day <= 31:
            return f"{m3.group(1)}-{m3.group(2)}-{m3.group(3)}"
    return None


def fetch_mixcloud_episodes(max_pages=3, known_slugs=None, urlopen=None):
    items = []
    url = MIXCLOUD_API
    for _ in range(max_pages):
        if not url:
            break
        status, text = _http_fetch(url, urlopen=urlopen)
        if status < 200 or status >= 300:
            raise RuntimeError(f"Mixcloud API error: {status}")
        payload = json.loads(text)
        saw_known = False
        data = payload.get("data")
        if isinstance(data, list):
            for ep in data:
                slug = ep.get("slug")
                if known_slugs is not None and slug in known_slugs:
                    saw_known = True
                ep_date = (
                    parse_date_from_text(ep.get("name"))
                    or parse_date_from_text(slug)
                    or iso_date_in_time_zone(ep.get("created_time"))
                )
                pictures = ep.get("pictures") or {}
                items.append({
                    "mixcloudKey": ep.get("key"),
                    "mixcloudUrl": ep.get("url"),
                    "name": ep.get("name"),
                    "slug": slug,
                    "date": ep_date,
                    "audioLength": ep.get("audio_length") or 0,
                    "picture": pictures.get("large") or pictures.get("medium") or None,
                    "createdTime": ep.get("created_time"),
                })
        if saw_known:
            break
        paging = payload.get("paging") or {}
        url = paging.get("next") or None
    return items


def fetch_spinitron_episodes(max_pages=3, stop_before_date=None, urlopen=None):
    by_id = {}
    for page in range(1, max_pages + 1):
        url = SPINITRON_SHOW_URL if page == 1 else f"{SPINITRON_SHOW_URL}&page={page}"
        status, page_html = _http_fetch(url, urlopen=urlopen)
        if status < 200 or status >= 300:
            break
        found_on_page = 0
        min_date_on_page = None
        for match in _SPINITRON_BLOCK_RE.finditer(page_html):
            playlist_id = match.group(1)
            ep_date = parse_date_from_text(match.group(2))
            if playlist_id and ep_date and playlist_id not in by_id:
                by_id[playlist_id] = {
                    "spinitronId": playlist_id,
                    "spinitronUrl": f"{SPINITRON_PL_BASE}{playlist_id}/My-Tiny-Morning-Show",
                    "date": ep_date,
                }
                found_on_page += 1
                if min_date_on_page is None or ep_date < min_date_on_page:
                    min_date_on_page = ep_date
        if found_on_page == 0:
            break
        if stop_before_date and min_date_on_page and min_date_on_page <= stop_before_date:
            break
    return list(by_id.values())


def parse_time_to_minutes(time_str):
    cleaned = decode_html(time_str).strip()
    match = _TIME_RE.search(cleaned)
    if not match:
        return None
    hours = int(match.group(1))
    minutes = int(match.group(2))
    period = match.group(3).upper()
    if period == "PM" and hours != 12:
        hours += 12
    if period == "AM" and hours == 12:
        hours = 0
    return hours * 60 + minutes


def get_tracklist(playlist_id, urlopen=None):
    pid = str(playlist_id)
    if not _DIGITS_RE.match(pid):
        raise ValueError("Invalid playlist ID")

    url = f"{SPINITRON_PL_BASE}{pid}/My-Tiny-Morning-Show"
    status, page_html = _http_fetch(url, urlopen=urlopen)
    if status < 200 or status >= 300:
        raise RuntimeError(f"Spinitron error: {status}")

    start_match = _SHOW_START_RE.search(page_html)
    show_start_minutes = parse_time_to_minutes(start_match.group(1)) if start_match else None

    desc_match = _DESC_RE.search(page_html)
    if desc_match:
        stripped = re.sub(r"<[^>]+>", " ", desc_match.group(1))
        description = decode_html(re.sub(r"\s+", " ", stripped).strip())
    else:
        description = ""

    tracks = []
    for row_match in _SPIN_ROW_RE.finditer(page_html):
        try:
            spin_data = json.loads(decode_html(row_match.group(1)))
        except (ValueError, TypeError):
            continue
        if not isinstance(spin_data, dict):
            continue

        row_html = row_match.group(2)
        time_match = _SPIN_TIME_RE.search(row_html)
        time_label = re.sub(r"\s+", " ", decode_html(time_match.group(1))).strip() if time_match else ""
        spin_minutes = parse_time_to_minutes(time_label)

        if show_start_minutes is None and spin_minutes is not None:
            show_start_minutes = spin_minutes

        offset_seconds = 0
        if spin_minutes is not None and show_start_minutes is not None:
            diff = spin_minutes - show_start_minutes
            if diff < -60:
                diff += 24 * 60
            offset_seconds = max(0, diff * 60)

        art_match = _SPIN_ART_RE.search(row_html)
        artwork = art_match.group(1) if art_match else None

        tracks.append({
            "artist": spin_data.get("a") or "",
            "song": spin_data.get("s") or "",
            "album": spin_data.get("r") or "",
            "time": time_label,
            "offsetSeconds": offset_seconds,
            "artwork": artwork,
        })

    return {
        "playlistId": pid,
        "spinitronUrl": url,
        "description": description,
        "tracks": tracks,
    }


def normalize_match_key(text):
    return _NON_ALNUM_RE.sub("", str(text or "").lower())


def _normalize_base_song_key(text):
    stripped = _PARENS_RE.sub(" ", str(text or ""))
    stripped = _BRACKETS_RE.sub(" ", stripped)
    stripped = _FEAT_RE.sub(" ", stripped)
    return normalize_match_key(stripped)


def _to_nonneg_int(val):
    try:
        num = float(val)
    except (TypeError, ValueError):
        return 0
    if math.isnan(num) or num <= 0:
        return 0
    return int(math.floor(num))


def normalize_track_offsets(tracks, audio_length=0):
    max_audio = _to_nonneg_int(audio_length)
    result = [
        {**t, "offsetSeconds": _to_nonneg_int(t.get("offsetSeconds"))}
        for t in tracks
    ]

    if max_audio > 0:
        for t in result:
            if t["offsetSeconds"] > max_audio:
                t["offsetSeconds"] = max_audio

    max_offset = 0
    for track in result:
        if track["offsetSeconds"] < max_offset:
            track["offsetSeconds"] = max_offset
        else:
            max_offset = track["offsetSeconds"]

    has_positive = any(t["offsetSeconds"] > 0 for t in result)
    if has_positive:
        for i in range(1, len(result)):
            if result[i]["offsetSeconds"] == 0:
                next_positive = next((t["offsetSeconds"] for t in result[i + 1 :] if t["offsetSeconds"] > 0), None)
                if next_positive:
                    result[i]["offsetSeconds"] = min(next_positive, result[i - 1]["offsetSeconds"] or 1)
                else:
                    result[i]["offsetSeconds"] = 1

    return result


def get_mixcloud_tracklist(slug, urlopen=None):
    slug_str = str(slug)
    if not _SLUG_RE.match(slug_str):
        raise ValueError("Invalid Mixcloud slug")

    body = json.dumps({
        "query": MIXCLOUD_TRACKS_QUERY,
        "variables": {"username": MIXCLOUD_USER, "slug": slug_str},
    })
    status, text = _http_fetch(
        MIXCLOUD_GRAPHQL,
        method="POST",
        headers={"Content-Type": "application/json"},
        body=body,
        urlopen=urlopen,
    )
    if status < 200 or status >= 300:
        raise RuntimeError(f"Mixcloud GraphQL error: {status}")

    payload = json.loads(text)
    cloudcast = (payload.get("data") or {}).get("cloudcastLookup")
    if not cloudcast:
        raise RuntimeError("Episode not found on Mixcloud")

    tracks = []
    for section in cloudcast.get("sections") or []:
        if section.get("__typename") == "TrackSection" and (section.get("songName") or section.get("artistName")):
            tracks.append({
                "artist": section.get("artistName") or "",
                "song": section.get("songName") or "",
                "album": "",
                "time": "",
                "offsetSeconds": max(0, int(section.get("startSeconds") or 0)),
                "artwork": None,
            })

    return {
        "slug": slug_str,
        "description": (cloudcast.get("description") or "").strip(),
        "audioLength": cloudcast.get("audioLength") or 0,
        "tracks": tracks,
    }


def fetch_episode_tracks(slug, spinitron_id=None, urlopen=None):
    valid_spinitron_id = (
        str(spinitron_id)
        if spinitron_id is not None and _DIGITS_RE.match(str(spinitron_id))
        else None
    )

    try:
        mc_result = get_mixcloud_tracklist(slug, urlopen=urlopen)
    except Exception:
        mc_result = None

    sp_result = None
    if valid_spinitron_id:
        try:
            sp_result = get_tracklist(valid_spinitron_id, urlopen=urlopen)
        except Exception:
            sp_result = None

    if mc_result is None:
        raise RuntimeError("Failed to load tracklist from Mixcloud")

    sp_by_song = {}
    sp_by_base_song = {}
    sp_tracks = sp_result["tracks"] if sp_result else []
    for track in sp_tracks:
        key = normalize_match_key(track.get("song"))
        if key and key not in sp_by_song:
            sp_by_song[key] = track
        base_key = _normalize_base_song_key(track.get("song"))
        if base_key and base_key not in sp_by_base_song:
            sp_by_base_song[base_key] = track

    if len(mc_result["tracks"]) == 0 and len(sp_tracks) > 0:
        return {
            "source": "spinitron",
            "slug": slug,
            "spinitronId": sp_result["playlistId"],
            "spinitronUrl": sp_result["spinitronUrl"],
            "description": mc_result["description"] or sp_result["description"] or "",
            "tracks": normalize_track_offsets(sp_tracks, mc_result["audioLength"]),
        }

    mc_has_positive = any(_to_nonneg_int(t.get("offsetSeconds")) > 0 for t in mc_result["tracks"])
    sp_has_positive = any(_to_nonneg_int(t.get("offsetSeconds")) > 0 for t in sp_tracks)
    use_spinitron_timestamps = len(mc_result["tracks"]) > 1 and not mc_has_positive and sp_has_positive
    same_length = len(mc_result["tracks"]) == len(sp_tracks)

    tracks = []
    for idx, track in enumerate(mc_result["tracks"]):
        sp_match = (
            sp_by_song.get(normalize_match_key(track.get("song")))
            or sp_by_base_song.get(_normalize_base_song_key(track.get("song")))
            or (sp_tracks[idx] if use_spinitron_timestamps and same_length else None)
        )
        tracks.append({
            **track,
            "offsetSeconds": sp_match["offsetSeconds"] if (use_spinitron_timestamps and sp_match) else track["offsetSeconds"],
            "album": (sp_match.get("album") if sp_match else None) or track["album"],
            "artwork": (sp_match.get("artwork") if sp_match else None) or track["artwork"],
        })

    audio_length = mc_result["audioLength"]
    if use_spinitron_timestamps or (audio_length > 0 and any(t["offsetSeconds"] > audio_length for t in tracks)):
        tracks = normalize_track_offsets(tracks, audio_length)

    return {
        "source": "mixcloud+spinitron" if sp_result else "mixcloud",
        "slug": slug,
        "spinitronId": sp_result["playlistId"] if sp_result else None,
        "spinitronUrl": sp_result["spinitronUrl"] if sp_result else None,
        "description": mc_result["description"] or (sp_result["description"] if sp_result else "") or "",
        "tracks": tracks,
    }
