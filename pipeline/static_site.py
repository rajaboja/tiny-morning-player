import json
import math
from pathlib import Path
import re
import shutil
import urllib.parse

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_PUBLIC_DIR = REPO_ROOT / "public"
DEFAULT_OUT_DIR = REPO_ROOT / "dist"
STATIC_ASSETS = ["styles.css", "app.js", "lib.js", "storage.js"]

HTMX_CDN_URL = "https://cdn.jsdelivr.net/npm/htmx.org@2.0.11/dist/htmx.min.js"
HTMX_CDN_INTEGRITY = "sha384-2OatzQy1H+Zd/IIrjr1TcuDGqLXeHhbooAyJY1KdQMKnr4LZ22k31GBLdYKHmVjg"

SHARE_ICON_SVG = (
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>'
    '<line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>'
)
HEART_OUTLINE_SVG = (
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78'
    'l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>'
)
LIST_ADD_SVG = (
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>'
)

SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
_ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
_EPISODE_SEGMENT_SPLIT_RE = re.compile(
    r"\s+[-–—]\s+|,\s+(?=(?:on\s+)?my\s+tiny\s+morning\s+show\b)",
    re.IGNORECASE,
)
_EPISODE_DATE_SEGMENT_RE = re.compile(
    r"^(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|"
    r"aug(?:ust)?|sep(?:t(?:ember)?)?|occ?t(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
    r"[,\s]+\d{1,2}(?:st|nd|rd|th)?[,\s]+\d{4}|\d{4}-?\d{2}-?\d{2})(?:\s*(?:\(fixed\)|v\d+))?$",
    re.IGNORECASE,
)
_EPISODE_HOST_SEGMENT_RE = re.compile(
    r"^(?:(?:with\s+)?(?:host(?:ed\s+by)?)[,:\s]+)?bob\s+boilen(?:\s*,?\s*(?:host|picks))?$",
    re.IGNORECASE,
)
_EPISODE_SHOW_SEGMENT_RE = re.compile(
    r"^(?:on\s+)?my\s+tiny\s+morning\s+show(?:\s+\d{4})?(?:\s*\(([^)]+)\))?$",
    re.IGNORECASE,
)


def format_duration(seconds):
    s = max(0, int(math.floor(seconds or 0)))
    h = s // 3600
    m = (s % 3600) // 60
    sec = s % 60
    if h > 0:
        return f"{h}:{m:02d}:{sec:02d}"
    return f"{m}:{sec:02d}"


def escape_html(text):
    return (
        str(text or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def format_episode_length(seconds):
    if not seconds:
        return ""
    mins = int(math.floor(seconds / 60 + 0.5))
    h = mins // 60
    m = mins % 60
    return f"{h}h {m:02d}m" if h > 0 else f"{m}m"


def format_episode_date(iso_date):
    match = _ISO_DATE_RE.match(str(iso_date or ""))
    if not match:
        return ""
    month_idx = int(match.group(2)) - 1
    day = int(match.group(3))
    if month_idx < 0 or month_idx > 11 or day < 1 or day > 31:
        return ""
    return f"{SHORT_MONTHS[month_idx]} {day}, {match.group(1)}"


def extract_episode_subtitle(name):
    if not name:
        return ""
    raw_segments = [s.strip() for s in _EPISODE_SEGMENT_SPLIT_RE.split(str(name)) if s.strip()]
    kept = []
    for seg in raw_segments:
        show_match = _EPISODE_SHOW_SEGMENT_RE.match(seg)
        if show_match:
            paren = (show_match.group(1) or "").strip()
            if paren:
                kept.append(paren)
            continue
        if _EPISODE_HOST_SEGMENT_RE.match(seg):
            continue
        if _EPISODE_DATE_SEGMENT_RE.match(seg):
            continue
        kept.append(seg)
    return " — ".join(kept)


def format_track_label(track):
    artist = track.get("artist")
    song = track.get("song")
    if artist and song:
        return f"{artist} — {song}"
    return song or artist or "Track"


def safe_json_for_script(data):
    return (
        json.dumps(data, separators=(",", ":"), ensure_ascii=False)
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def _render_episode_sidebar_button(ep, idx, is_first):
    dur = format_episode_length(ep.get("audioLength"))
    formatted_date = format_episode_date(ep.get("date"))
    primary = formatted_date or ep.get("date") or ep.get("name") or "Unknown date"
    subtitle = extract_episode_subtitle(ep.get("name")) if (formatted_date or ep.get("date")) else ""
    dur_html = f'<span class="episode-duration">{escape_html(dur)}</span>' if dur else ""
    subtitle_html = f'<div class="episode-name">{escape_html(subtitle)}</div>' if subtitle else ""
    encoded_slug = urllib.parse.quote(ep["slug"], safe="-_.!~*'()")
    partial_url = f"./partials/episodes/{encoded_slug}.html"
    active_cls = " active" if is_first else ""
    img_html = f'<img src="{escape_html(ep["picture"])}" alt="" loading="lazy">' if ep.get("picture") else ""
    return (
        f'\n      <button type="button" class="episode-item{active_cls}" data-idx="{idx}" '
        f'data-slug="{escape_html(ep["slug"])}" hx-get="{partial_url}" hx-target="#episode-view" '
        f'hx-swap="innerHTML" title="{escape_html(ep.get("name") or primary)}">\n'
        f"        {img_html}\n"
        f'        <div class="episode-info">\n'
        f'          <div class="episode-row">\n'
        f'            <span class="episode-date">{escape_html(primary)}</span>\n'
        f"            {dur_html}\n"
        f"          </div>\n"
        f"          {subtitle_html}\n"
        f"        </div>\n"
        f"      </button>"
    )


def render_episode_partial(episode, tracklist=None):
    tl = tracklist or {}
    tracks = tl.get("tracks") if isinstance(tl.get("tracks"), list) else []
    description = tl.get("description") or ""
    spinitron_url = episode.get("spinitronUrl")
    spinitron_style = "" if spinitron_url else ' style="display:none"'
    spinitron_href = f' href="{escape_html(spinitron_url)}"' if spinitron_url else ""
    art_src = f' src="{escape_html(episode["picture"])}"' if episode.get("picture") else ""

    if not tracks:
        ep_date = escape_html(episode.get("date") or "this episode")
        tracklist_html = (
            '\n      <div class="status">\n'
            f"        No tracklist available for {ep_date}.\n"
            "        <br><br>\n"
            '        <button type="button" id="play-full-ep" class="play-btn" style="width:auto;padding:6px 14px;border-radius:6px;">\n'
            "          Play full episode on Mixcloud\n"
            "        </button>\n"
            "      </div>"
        )
    else:
        rows = []
        for idx, track in enumerate(tracks):
            label = format_track_label(track)
            offset = max(0, int(math.floor(track.get("offsetSeconds") or 0)))
            rows.append(
                f'\n        <tr class="track-row" data-idx="{idx}">\n'
                '          <td class="track-play">\n'
                f'            <button type="button" class="play-btn" aria-label="Play {escape_html(track.get("song"))}">&#9654;</button>\n'
                "          </td>\n"
                '          <td class="track-offset">\n'
                f"            <div>{format_duration(offset)}</div>\n"
                "          </td>\n"
                '          <td class="track-info">\n'
                f'            <div class="track-song">{escape_html(track.get("song"))}</div>\n'
                f'            <div class="track-artist">{escape_html(track.get("artist"))}</div>\n'
                "          </td>\n"
                f'          <td class="track-album">{escape_html(track.get("album"))}</td>\n'
                '          <td class="track-share">\n'
                '            <div class="track-actions-wrap">\n'
                f'              <button type="button" class="fav-btn" aria-label="Add to favorites: {escape_html(label)}" aria-pressed="false" title="Favorite track">{HEART_OUTLINE_SVG}</button>\n'
                f'              <button type="button" class="list-add-btn" aria-label="Add {escape_html(label)} to list" title="Add to list">{LIST_ADD_SVG}</button>\n'
                f'              <button type="button" class="share-btn" aria-label="Share {escape_html(label)}" title="Share track link">{SHARE_ICON_SVG}</button>\n'
                "            </div>\n"
                "          </td>\n"
                "        </tr>"
            )
        rows_html = "".join(rows)
        tracklist_html = (
            '\n      <table class="track-table">\n'
            "        <thead>\n"
            "          <tr>\n"
            "            <th></th>\n"
            "            <th>Time</th>\n"
            "            <th>Track / Artist</th>\n"
            "            <th>Album</th>\n"
            "            <th></th>\n"
            "          </tr>\n"
            "        </thead>\n"
            f"        <tbody>{rows_html}\n"
            "        </tbody>\n"
            "      </table>"
        )

    payload = {
        "episode": episode,
        "description": description,
        "tracks": tracks,
    }

    return (
        '<div id="episode-header" class="episode-header">\n'
        f'  <img id="ep-art" class="ep-art"{art_src} alt="">\n'
        '  <div class="ep-meta">\n'
        f'    <h2 id="ep-title">{escape_html(episode.get("name"))}</h2>\n'
        f'    <p id="ep-desc" class="ep-desc">{escape_html(description)}</p>\n'
        '    <div class="ep-links">\n'
        f'      <a id="ep-mixcloud-link" href="{escape_html(episode.get("mixcloudUrl"))}" target="_blank" rel="noopener">Mixcloud</a>\n'
        f'      <a id="ep-spinitron-link"{spinitron_href} target="_blank" rel="noopener"{spinitron_style}>Spinitron</a>\n'
        "    </div>\n"
        "  </div>\n"
        "</div>\n"
        f'<div id="tracklist-container" class="tracklist-container">{tracklist_html}\n'
        "</div>\n"
        f'<script type="application/json" id="episode-data">{safe_json_for_script(payload)}</script>\n'
    )


def render_index_html(episodes=None, initial_episode_partial=""):
    ep_list = list(episodes) if episodes else []
    if ep_list:
        sidebar_items = "".join(
            _render_episode_sidebar_button(ep, idx, idx == 0)
            for idx, ep in enumerate(ep_list)
        )
    else:
        sidebar_items = '<div class="status">No episodes found.</div>'

    initial_view_html = (
        initial_episode_partial
        or '<div id="tracklist-container" class="tracklist-container"><div class="status">Select an episode to view its tracklist.</div></div>'
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="theme-color" content="#1c1a18">
  <script>
    (function () {{
      var saved = null;
      try {{ saved = localStorage.getItem('theme'); }} catch (e) {{}}
      var prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
      var theme = (saved === 'light' || saved === 'dark') ? saved : (prefersLight ? 'light' : 'dark');
      document.documentElement.dataset.theme = theme;
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', theme === 'light' ? '#f3f1ec' : '#1c1a18');
    }})();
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
              Episodes <span id="episode-count" class="badge">{len(ep_list)}</span>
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
        <div id="episode-list" class="episode-list">{sidebar_items}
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
{initial_view_html}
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

  <script src="{HTMX_CDN_URL}" integrity="{HTMX_CDN_INTEGRITY}" crossorigin="anonymous"></script>
  <script src="https://widget.mixcloud.com/media/js/widgetApi.js"></script>
  <script type="module" src="./app.js"></script>
</body>
</html>
"""


def build_static_site(store, out_dir=None, public_dir=None):
    resolved_out = Path(out_dir).resolve() if out_dir else DEFAULT_OUT_DIR
    resolved_public = Path(public_dir).resolve() if public_dir else DEFAULT_PUBLIC_DIR

    partials_dir = resolved_out / "partials" / "episodes"
    tracks_data_dir = resolved_out / "data" / "tracks"

    if resolved_out.exists():
        shutil.rmtree(resolved_out)
    partials_dir.mkdir(parents=True, exist_ok=True)
    tracks_data_dir.mkdir(parents=True, exist_ok=True)

    episodes = store.get_episodes()
    all_tracks = store.get_all_episode_tracks()
    initial_partial = ""
    track_count = 0

    for idx, ep in enumerate(episodes):
        archived = all_tracks.get(ep["slug"])
        if archived:
            track_payload = {
                "source": archived["source"],
                "slug": archived["slug"],
                "spinitronId": archived["spinitronId"],
                "spinitronUrl": archived["spinitronUrl"],
                "description": archived.get("description") or "",
                "tracks": archived.get("tracks") or [],
            }
        else:
            track_payload = {
                "source": "db",
                "slug": ep["slug"],
                "spinitronId": ep.get("spinitronId") or None,
                "spinitronUrl": ep.get("spinitronUrl") or None,
                "description": "",
                "tracks": [],
            }

        track_count += len(track_payload["tracks"])
        partial_html = render_episode_partial(ep, track_payload)
        if idx == 0:
            initial_partial = partial_html

        (partials_dir / f"{ep['slug']}.html").write_text(partial_html, encoding="utf-8")
        (tracks_data_dir / f"{ep['slug']}.json").write_text(
            json.dumps(track_payload, separators=(",", ":"), ensure_ascii=False),
            encoding="utf-8",
        )

    (resolved_out / "index.html").write_text(
        render_index_html(episodes, initial_partial),
        encoding="utf-8",
    )
    (resolved_out / "data" / "episodes.json").write_text(
        json.dumps({"episodes": episodes}, separators=(",", ":"), ensure_ascii=False),
        encoding="utf-8",
    )
    (resolved_out / ".nojekyll").write_text("", encoding="utf-8")

    for filename in STATIC_ASSETS:
        shutil.copyfile(resolved_public / filename, resolved_out / filename)

    return {
        "outDir": str(resolved_out),
        "episodeCount": len(episodes),
        "partialCount": len(episodes),
        "trackCount": track_count,
    }
