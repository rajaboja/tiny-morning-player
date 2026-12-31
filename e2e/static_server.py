#!/usr/bin/env python3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import signal
import sys
import tempfile
import urllib.parse

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline.db import create_store
from pipeline.static_site import build_static_site

PORT = int(os.environ.get("PORT") or 3100)
SUBPATH_PREFIX = "/tiny-morning-player"
PLACEHOLDER_IMG = (
    'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">'
    '<rect width="64" height="64" fill="%23334155"/></svg>'
)

MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}

EPISODES = [
    {
        "mixcloudKey": "/bob-boilen/ep-morning-1/",
        "mixcloudUrl": "https://www.mixcloud.com/bob-boilen/ep-morning-1/",
        "name": "My Tiny Morning Show - Jan 10, 2026",
        "slug": "ep-morning-1",
        "date": "2026-01-10",
        "audioLength": 7200,
        "picture": PLACEHOLDER_IMG,
        "createdTime": "2026-01-10T15:00:00Z",
        "spinitronId": "1001",
        "spinitronUrl": "https://spinitron.com/WOWD/pl/1001/My-Tiny-Morning-Show",
    },
    {
        "mixcloudKey": "/bob-boilen/ep-morning-2/",
        "mixcloudUrl": "https://www.mixcloud.com/bob-boilen/ep-morning-2/",
        "name": "My Tiny Morning Show - Jan 03, 2026",
        "slug": "ep-morning-2",
        "date": "2026-01-03",
        "audioLength": 3600,
        "picture": PLACEHOLDER_IMG,
        "createdTime": "2026-01-03T15:00:00Z",
        "spinitronId": "1002",
        "spinitronUrl": "https://spinitron.com/WOWD/pl/1002/My-Tiny-Morning-Show",
    },
    {
        "mixcloudKey": "/bob-boilen/ep-no-tracks/",
        "mixcloudUrl": "https://www.mixcloud.com/bob-boilen/ep-no-tracks/",
        "name": "My Tiny Morning Show - Dec 27, 2025",
        "slug": "ep-no-tracks",
        "date": "2025-12-27",
        "audioLength": 5400,
        "picture": PLACEHOLDER_IMG,
        "createdTime": "2025-12-27T15:00:00Z",
        "spinitronId": None,
        "spinitronUrl": None,
    },
]

TRACKS_BY_SLUG = {
    "ep-morning-1": {
        "source": "mixcloud+spinitron",
        "slug": "ep-morning-1",
        "spinitronId": "1001",
        "spinitronUrl": "https://spinitron.com/WOWD/pl/1001/My-Tiny-Morning-Show",
        "description": "Fresh morning tunes for Saturday.",
        "tracks": [
            {
                "artist": "Miles Davis",
                "song": "Blue in Green",
                "album": "Kind of Blue",
                "time": "8:00 AM",
                "offsetSeconds": 0,
                "artwork": None,
            },
            {
                "artist": "Khruangbin",
                "song": "Time (You and I)",
                "album": "Mordechai",
                "time": "8:02 AM",
                "offsetSeconds": 120,
                "artwork": None,
            },
            {
                "artist": "Nina Simone",
                "song": "Feeling Good",
                "album": "I Put a Spell on You",
                "time": "8:05 AM",
                "offsetSeconds": 300,
                "artwork": None,
            },
        ],
    },
    "ep-morning-2": {
        "source": "mixcloud+spinitron",
        "slug": "ep-morning-2",
        "spinitronId": "1002",
        "spinitronUrl": "https://spinitron.com/WOWD/pl/1002/My-Tiny-Morning-Show",
        "description": "New Year weekend edition.",
        "tracks": [
            {
                "artist": "Bill Evans",
                "song": "Peace Piece",
                "album": "Everybody Digs Bill Evans",
                "time": "8:00 AM",
                "offsetSeconds": 0,
                "artwork": None,
            },
            {
                "artist": "Stereolab",
                "song": "French Disko",
                "album": "Switched On",
                "time": "8:04 AM",
                "offsetSeconds": 240,
                "artwork": None,
            },
        ],
    },
    "ep-no-tracks": {
        "source": "spinitron",
        "slug": "ep-no-tracks",
        "spinitronId": None,
        "spinitronUrl": None,
        "description": "Archive episode without tracklist.",
        "tracks": [],
    },
}


def make_handler(out_dir):
    out_root = Path(out_dir).resolve()

    class StaticFixtureHandler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return None

        def _send_text(self, status, body, content_type="text/plain; charset=utf-8"):
            data = body.encode("utf-8") if isinstance(body, str) else body
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            parsed = urllib.parse.urlsplit(self.path)
            pathname = parsed.path

            if pathname == "/health":
                self._send_text(200, json.dumps({"ok": True}), "application/json")
                return

            if pathname == SUBPATH_PREFIX:
                search = f"?{parsed.query}" if parsed.query else ""
                self.send_response(301)
                self.send_header("Location", f"{SUBPATH_PREFIX}/{search}")
                self.end_headers()
                return

            if pathname.startswith(f"{SUBPATH_PREFIX}/"):
                pathname = pathname[len(SUBPATH_PREFIX):]

            rel_path = "index.html" if pathname == "/" else urllib.parse.unquote(pathname).lstrip("/")
            full_path = (out_root / rel_path).resolve()
            if not full_path.is_relative_to(out_root):
                self._send_text(403, "Forbidden")
                return

            if not full_path.is_file():
                self._send_text(404, "Not Found")
                return

            content = full_path.read_bytes()
            mime = MIME_TYPES.get(full_path.suffix, "application/octet-stream")
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def _method_not_allowed(self):
            self._send_text(405, "Method Not Allowed")

        do_POST = _method_not_allowed
        do_PUT = _method_not_allowed
        do_DELETE = _method_not_allowed
        do_PATCH = _method_not_allowed

    return StaticFixtureHandler


def main():
    out_dir = tempfile.mkdtemp(prefix="tmp-e2e-static-")
    with create_store(url=":memory:") as store:
        store.save_episodes(EPISODES, 1000)
        for slug, data in TRACKS_BY_SLUG.items():
            store.save_episode_tracks(slug, data, 1000)
        build_static_site(store, out_dir=out_dir)

    server = ThreadingHTTPServer(("127.0.0.1", PORT), make_handler(out_dir))

    def shutdown_handler(signum, frame):
        raise SystemExit(0)

    signal.signal(signal.SIGINT, shutdown_handler)
    signal.signal(signal.SIGTERM, shutdown_handler)

    print(f"Static E2E fixture server listening on http://127.0.0.1:{PORT} (dir: {out_dir})", flush=True)
    try:
        server.serve_forever()
    except (KeyboardInterrupt, SystemExit):
        pass
    finally:
        server.server_close()
        shutil.rmtree(out_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
