import json
from pathlib import Path
import re
import shutil
import tempfile
import unittest

from pipeline.db import create_store
from pipeline.static_site import (
    HTMX_CDN_URL,
    build_static_site,
    extract_episode_subtitle,
    format_duration,
    format_episode_date,
    format_episode_length,
    render_episode_partial,
    render_index_html,
)

SAMPLE_EPISODES = [
    {
        "mixcloudKey": "/bob-boilen/ep-morning-1/",
        "mixcloudUrl": "https://www.mixcloud.com/bob-boilen/ep-morning-1/",
        "name": "My Tiny Morning Show - Jan 10, 2026",
        "slug": "ep-morning-1",
        "date": "2026-01-10",
        "audioLength": 7200,
        "picture": "https://img.example/ep1.jpg",
        "createdTime": "2026-01-10T15:00:00Z",
        "spinitronId": "1001",
        "spinitronUrl": "https://spinitron.com/WOWD/pl/1001/Show",
    },
    {
        "mixcloudKey": "/bob-boilen/ep-no-tracks/",
        "mixcloudUrl": "https://www.mixcloud.com/bob-boilen/ep-no-tracks/",
        "name": 'Special </script> & "Friends" - Dec 27, 2025',
        "slug": "ep-no-tracks",
        "date": "2025-12-27",
        "audioLength": 5400,
        "picture": None,
        "createdTime": "2025-12-27T15:00:00Z",
        "spinitronId": None,
        "spinitronUrl": None,
    },
]

SAMPLE_TRACKS_1 = {
    "source": "mixcloud+spinitron",
    "spinitronId": "1001",
    "spinitronUrl": "https://spinitron.com/WOWD/pl/1001/Show",
    "description": 'Cozy <morning> & "tunes" </script>',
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
            "song": "Time (You & I)",
            "album": "Mordechai",
            "time": "8:02 AM",
            "offsetSeconds": 120,
            "artwork": None,
        },
    ],
}


class StaticSiteTests(unittest.TestCase):
    def test_formatting_helpers_match_frontend_lib(self):
        self.assertEqual(format_duration(0), "0:00")
        self.assertEqual(format_duration(125), "2:05")
        self.assertEqual(format_duration(3661), "1:01:01")
        self.assertEqual(format_episode_length(7200), "2h 00m")
        self.assertEqual(format_episode_length(2700), "45m")
        self.assertEqual(format_episode_date("2026-01-10"), "Jan 10, 2026")
        self.assertEqual(extract_episode_subtitle("My Tiny Morning Show - Jan 10, 2026"), "")
        self.assertEqual(
            extract_episode_subtitle("Guest DJ Special - My Tiny Morning Show - Host Bob Boilen - Jan 10, 2026"),
            "Guest DJ Special",
        )

    def test_renders_episode_partial_with_escaped_html_and_safe_json(self):
        html_str = render_episode_partial(SAMPLE_EPISODES[0], SAMPLE_TRACKS_1)

        self.assertRegex(html_str, r'id="episode-header"')
        self.assertRegex(html_str, r'id="ep-title"[^>]*>My Tiny Morning Show - Jan 10, 2026<')
        self.assertRegex(html_str, r"Cozy &lt;morning&gt; &amp; &quot;tunes&quot; &lt;/script&gt;")
        self.assertRegex(html_str, r'data-idx="0"')
        self.assertRegex(html_str, r'data-idx="1"')
        self.assertRegex(html_str, r"Khruangbin")
        self.assertRegex(html_str, r"Time \(You &amp; I\)")
        self.assertRegex(html_str, r"2:00")
        self.assertRegex(html_str, r'<script type="application/json" id="episode-data">')

        json_match = re.search(r'<script type="application/json" id="episode-data">([\s\S]*?)</script>', html_str)
        self.assertIsNotNone(json_match)
        self.assertNotIn("</script>", json_match.group(1))
        payload = json.loads(json_match.group(1))
        self.assertEqual(payload["episode"]["slug"], "ep-morning-1")
        self.assertEqual(len(payload["tracks"]), 2)
        self.assertEqual(payload["description"], 'Cozy <morning> & "tunes" </script>')

    def test_renders_empty_tracklist_fallback_button(self):
        html_str = render_episode_partial(SAMPLE_EPISODES[1], {"description": "", "tracks": []})
        self.assertRegex(html_str, r'id="play-full-ep"')
        self.assertRegex(html_str, r"No tracklist available for 2025-12-27")
        self.assertRegex(html_str, r'id="ep-spinitron-link"[^>]*style="display:none"')

    def test_renders_index_html_with_htmx_and_relative_assets(self):
        initial_partial = render_episode_partial(SAMPLE_EPISODES[0], SAMPLE_TRACKS_1)
        html_str = render_index_html(SAMPLE_EPISODES, initial_partial)

        self.assertIn(HTMX_CDN_URL, html_str)
        self.assertRegex(html_str, r'href="\./styles\.css"')
        self.assertRegex(html_str, r'src="\./app\.js"')
        self.assertNotRegex(html_str, r'href="/styles\.css"')
        self.assertNotRegex(html_str, r'src="/app\.js"')

        self.assertRegex(html_str, r'hx-get="\./partials/episodes/ep-morning-1\.html"')
        self.assertRegex(html_str, r'hx-get="\./partials/episodes/ep-no-tracks\.html"')
        self.assertRegex(html_str, r'hx-target="#episode-view"')
        self.assertRegex(html_str, r'hx-swap="innerHTML"')
        self.assertRegex(html_str, r'id="episode-count"[^>]*>2<')

        ep_view_close = html_str.find("</main>")
        footer_start = html_str.find('<footer class="player-bar">')
        self.assertTrue(ep_view_close > 0 and footer_start > ep_view_close)

    def test_builds_complete_static_site_from_database_store(self):
        tmp_dir = tempfile.mkdtemp(prefix="tmp-static-site-")
        try:
            with create_store(url=":memory:") as store:
                store.save_episodes(SAMPLE_EPISODES, 1000)
                store.save_episode_tracks("ep-morning-1", SAMPLE_TRACKS_1, 1000)
                store.save_episode_tracks(
                    "ep-no-tracks",
                    {"source": "spinitron", "description": "", "tracks": []},
                    1000,
                )

                summary = build_static_site(store, out_dir=tmp_dir)
                self.assertEqual(summary["episodeCount"], 2)
                self.assertEqual(summary["partialCount"], 2)
                self.assertEqual(summary["trackCount"], 2)

            out_root = Path(tmp_dir)
            expected_files = [
                ".nojekyll",
                "index.html",
                "styles.css",
                "app.js",
                "lib.js",
                "storage.js",
                "data/episodes.json",
                "data/tracks/ep-morning-1.json",
                "data/tracks/ep-no-tracks.json",
                "partials/episodes/ep-morning-1.html",
                "partials/episodes/ep-no-tracks.html",
            ]
            for rel in expected_files:
                self.assertTrue((out_root / rel).is_file(), f"expected {rel} to exist")

            episodes_json = json.loads((out_root / "data/episodes.json").read_text(encoding="utf-8"))
            self.assertEqual(len(episodes_json["episodes"]), 2)
            self.assertEqual(episodes_json["episodes"][0]["slug"], "ep-morning-1")

            track_json = json.loads((out_root / "data/tracks/ep-morning-1.json").read_text(encoding="utf-8"))
            self.assertEqual(track_json["slug"], "ep-morning-1")
            self.assertEqual(len(track_json["tracks"]), 2)
            self.assertEqual(track_json["tracks"][1]["artist"], "Khruangbin")
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
