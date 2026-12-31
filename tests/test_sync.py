from datetime import datetime, timezone
import unittest

from pipeline.db import create_store
from pipeline.sync import parse_sync_args, should_sync_episode_tracks, sync_database

NOW = int(datetime(2026, 2, 6, 15, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)


def make_episode(**overrides):
    slug = overrides.get("slug") or "ep-2026-02-04"
    ep_date = overrides["date"] if "date" in overrides else "2026-02-04"
    ep = {
        "slug": slug,
        "mixcloudKey": f"/bob-boilen/{slug}/",
        "mixcloudUrl": f"https://www.mixcloud.com/bob-boilen/{slug}/",
        "name": f"My Tiny Morning Show - {ep_date}",
        "date": ep_date,
        "audioLength": 7200,
        "picture": f"https://img/{slug}.jpg",
        "createdTime": f"{ep_date}T15:00:00Z",
        "spinitronId": None,
        "spinitronUrl": None,
    }
    ep.update(overrides)
    return ep


class SyncHelperTests(unittest.TestCase):
    def test_parses_cli_flags_with_defaults(self):
        self.assertEqual(
            parse_sync_args([]),
            {"full": False, "require_remote": False, "max_pages": 3, "recent_days": 30},
        )
        self.assertEqual(
            parse_sync_args(["--full"]),
            {"full": True, "require_remote": False, "max_pages": 10, "recent_days": 30},
        )
        self.assertEqual(
            parse_sync_args(["--full", "--require-remote", "--max-pages=5", "--recent-days", "14"]),
            {"full": True, "require_remote": True, "max_pages": 5, "recent_days": 14},
        )

    def test_decides_incrementally_which_episodes_need_tracklist_fetching(self):
        recent_ep = make_episode(slug="recent", date="2026-02-04", spinitronId="500")
        old_ep = make_episode(slug="old", date="2025-10-01", spinitronId="100")

        self.assertTrue(should_sync_episode_tracks(recent_ep, None, full=False, now=NOW, recent_days=30))
        self.assertFalse(
            should_sync_episode_tracks(
                recent_ep,
                {"source": "mixcloud+spinitron", "spinitronId": "500", "trackCount": 12, "fetchedAt": NOW - 1000},
                full=False,
                now=NOW,
                recent_days=30,
            )
        )
        self.assertTrue(
            should_sync_episode_tracks(
                recent_ep,
                {"source": "mixcloud", "spinitronId": None, "trackCount": 12, "fetchedAt": NOW - 1000},
                full=False,
                now=NOW,
                recent_days=30,
            )
        )
        self.assertTrue(
            should_sync_episode_tracks(
                recent_ep,
                {"source": "spinitron", "spinitronId": "500", "trackCount": 0, "fetchedAt": NOW - 1000},
                full=False,
                now=NOW,
                recent_days=30,
            )
        )
        self.assertFalse(
            should_sync_episode_tracks(
                old_ep,
                {"source": "spinitron", "spinitronId": "100", "trackCount": 0, "fetchedAt": NOW - 1000},
                full=False,
                now=NOW,
                recent_days=30,
            )
        )
        self.assertTrue(
            should_sync_episode_tracks(
                old_ep,
                {"source": "mixcloud+spinitron", "spinitronId": "100", "trackCount": 10, "fetchedAt": NOW - 1000},
                full=True,
                now=NOW,
                recent_days=30,
            )
        )


class SyncDatabaseTests(unittest.TestCase):
    def setUp(self):
        self.store = create_store(url=":memory:")
        self.store.init()

    def tearDown(self):
        self.store.close()

    def test_quiet_incremental_sync_with_zero_extra_fetches(self):
        existing = make_episode(
            slug="ep-jan-28",
            date="2026-01-28",
            spinitronId="1001",
            spinitronUrl="https://spinitron.com/WOWD/pl/1001/My-Tiny-Morning-Show",
        )
        self.store.save_episodes([existing], NOW - 86_400_000)
        self.store.save_episode_tracks(
            "ep-jan-28",
            {
                "source": "mixcloud+spinitron",
                "spinitronId": "1001",
                "spinitronUrl": existing["spinitronUrl"],
                "description": "Archived",
                "tracks": [{"artist": "Miles", "song": "So What", "album": "KoB", "time": "8:00 AM", "offsetSeconds": 0, "artwork": None}],
            },
            NOW - 86_400_000,
        )

        mc_opts = {}
        sp_calls = 0
        track_calls = 0

        def fake_mc(**kwargs):
            mc_opts.update(kwargs)
            return [existing]

        def fake_sp(**kwargs):
            nonlocal sp_calls
            sp_calls += 1
            return []

        def fake_tracks(slug, sp_id):
            nonlocal track_calls
            track_calls += 1
            raise AssertionError("should not be called")

        summary = sync_database(
            self.store,
            now=NOW,
            delay_ms=0,
            warn=lambda msg: None,
            deps={
                "fetch_mixcloud_episodes": fake_mc,
                "fetch_spinitron_episodes": fake_sp,
                "fetch_episode_tracks": fake_tracks,
            },
        )

        self.assertIn("ep-jan-28", mc_opts["known_slugs"])
        self.assertEqual(sp_calls, 0)
        self.assertEqual(track_calls, 0)
        self.assertEqual(summary["mode"], "incremental")
        self.assertEqual(summary["newEpisodes"], 0)
        self.assertEqual(summary["updatedEpisodes"], 0)
        self.assertEqual(summary["tracksFetched"], 0)
        self.assertEqual(summary["tracksSkipped"], 1)
        self.assertEqual(len(summary["errors"]), 0)
        self.assertEqual(self.store.get_episodes_synced_at(), NOW)

    def test_syncs_new_episodes_and_enriches_recent_mixcloud_only_tracklists(self):
        old_complete = make_episode(
            slug="ep-old",
            date="2025-11-05",
            spinitronId="900",
            spinitronUrl="https://spinitron.com/WOWD/pl/900/My-Tiny-Morning-Show",
        )
        recent_needs_spin = make_episode(
            slug="ep-jan-28",
            date="2026-01-28",
            spinitronId=None,
            spinitronUrl=None,
        )
        brand_new = make_episode(slug="ep-feb-04", date="2026-02-04")

        self.store.save_episodes([old_complete, recent_needs_spin], NOW - 86_400_000)
        self.store.save_episode_tracks(
            "ep-old",
            {
                "source": "mixcloud+spinitron",
                "spinitronId": "900",
                "spinitronUrl": old_complete["spinitronUrl"],
                "description": "Old complete",
                "tracks": [{"artist": "A", "song": "Old Song", "album": "Old LP", "time": "8:00 AM", "offsetSeconds": 0, "artwork": None}],
            },
            NOW - 86_400_000,
        )
        self.store.save_episode_tracks(
            "ep-jan-28",
            {
                "source": "mixcloud",
                "spinitronId": None,
                "spinitronUrl": None,
                "description": "MC only",
                "tracks": [{"artist": "B", "song": "Recent Song", "album": "", "time": "", "offsetSeconds": 10, "artwork": None}],
            },
            NOW - 86_400_000,
        )

        sp_opts = {}
        fetched_tracks = []

        def fake_sp(**kwargs):
            sp_opts.update(kwargs)
            return [
                {"spinitronId": "2002", "spinitronUrl": "https://spinitron.com/WOWD/pl/2002/My-Tiny-Morning-Show", "date": "2026-02-04"},
                {"spinitronId": "2001", "spinitronUrl": "https://spinitron.com/WOWD/pl/2001/My-Tiny-Morning-Show", "date": "2026-01-28"},
            ]

        def fake_tracks(slug, sp_id):
            fetched_tracks.append({"slug": slug, "spinitronId": sp_id})
            return {
                "source": "mixcloud+spinitron",
                "slug": slug,
                "spinitronId": sp_id,
                "spinitronUrl": f"https://spinitron.com/WOWD/pl/{sp_id}/My-Tiny-Morning-Show",
                "description": f"Synced {slug}",
                "tracks": [{"artist": "Artist", "song": f"Song {slug}", "album": "Album", "time": "8:00 AM", "offsetSeconds": 0, "artwork": None}],
            }

        summary = sync_database(
            self.store,
            now=NOW,
            delay_ms=0,
            warn=lambda msg: None,
            deps={
                "fetch_mixcloud_episodes": lambda **kwargs: [brand_new, recent_needs_spin],
                "fetch_spinitron_episodes": fake_sp,
                "fetch_episode_tracks": fake_tracks,
            },
        )

        self.assertEqual(sp_opts["stop_before_date"], "2026-01-25")
        self.assertEqual(summary["newEpisodes"], 1)
        self.assertEqual(summary["updatedEpisodes"], 1)
        self.assertEqual(summary["tracksFetched"], 2)
        self.assertEqual(summary["tracksSkipped"], 1)
        self.assertEqual(
            fetched_tracks,
            [
                {"slug": "ep-feb-04", "spinitronId": "2002"},
                {"slug": "ep-jan-28", "spinitronId": "2001"},
            ],
        )

        episodes = self.store.get_episodes()
        self.assertEqual(len(episodes), 3)
        by_slug = {e["slug"]: e for e in episodes}
        self.assertEqual(by_slug["ep-feb-04"]["spinitronId"], "2002")
        self.assertEqual(by_slug["ep-jan-28"]["spinitronId"], "2001")

        enriched = self.store.get_episode_tracks("ep-jan-28")
        self.assertEqual(enriched["source"], "mixcloud+spinitron")
        self.assertEqual(enriched["tracks"][0]["album"], "Album")

    def test_continues_past_tracklist_failures_and_supports_full_mode(self):
        ep1 = make_episode(slug="ep-1", date="2026-02-04", spinitronId="301")
        ep2 = make_episode(slug="ep-2", date="2026-01-28", spinitronId="302")
        self.store.save_episodes([ep1, ep2], NOW - 86_400_000)
        self.store.save_episode_tracks(
            "ep-1",
            {
                "source": "mixcloud+spinitron",
                "spinitronId": "301",
                "spinitronUrl": None,
                "description": "Existing 1",
                "tracks": [{"artist": "A", "song": "S1", "album": "", "time": "", "offsetSeconds": 0, "artwork": None}],
            },
            NOW - 86_400_000,
        )
        self.store.save_episode_tracks(
            "ep-2",
            {
                "source": "mixcloud+spinitron",
                "spinitronId": "302",
                "spinitronUrl": None,
                "description": "Existing 2",
                "tracks": [{"artist": "B", "song": "S2", "album": "", "time": "", "offsetSeconds": 0, "artwork": None}],
            },
            NOW - 86_400_000,
        )

        mc_opts = {}

        def fake_mc(**kwargs):
            mc_opts.update(kwargs)
            return [ep1, ep2]

        def fake_tracks(slug, sp_id):
            if slug == "ep-1":
                raise RuntimeError("Mixcloud 503")
            return {
                "source": "mixcloud+spinitron",
                "slug": slug,
                "spinitronId": "302",
                "spinitronUrl": None,
                "description": "Refreshed 2",
                "tracks": [{"artist": "B", "song": "S2 Updated", "album": "New", "time": "8:00 AM", "offsetSeconds": 0, "artwork": None}],
            }

        summary = sync_database(
            self.store,
            full=True,
            now=NOW,
            delay_ms=0,
            warn=lambda msg: None,
            deps={
                "fetch_mixcloud_episodes": fake_mc,
                "fetch_spinitron_episodes": lambda **kwargs: [],
                "fetch_episode_tracks": fake_tracks,
            },
        )

        self.assertIsNone(mc_opts["known_slugs"])
        self.assertEqual(summary["mode"], "full")
        self.assertEqual(summary["tracksAttempted"], 2)
        self.assertEqual(summary["tracksFetched"], 1)
        self.assertEqual(len(summary["errors"]), 1)
        self.assertEqual(summary["errors"][0]["slug"], "ep-1")

        refreshed = self.store.get_episode_tracks("ep-2")
        self.assertEqual(refreshed["tracks"][0]["song"], "S2 Updated")

    def test_matches_mixcloud_uploads_1_to_3_days_after_broadcast(self):
        thursday_upload = make_episode(
            slug="my-favorite-songs-of-2026",
            name="My Favorite Songs of 2026 - My Tiny Morning Show - Host Bob Boilen",
            date="2026-02-05",
            createdTime="2026-02-05T01:17:10Z",
            spinitronId=None,
            spinitronUrl=None,
        )
        self.store.save_episodes([thursday_upload], NOW - 86_400_000)
        self.store.save_episode_tracks(
            "my-favorite-songs-of-2026",
            {
                "source": "mixcloud",
                "spinitronId": None,
                "spinitronUrl": None,
                "description": "",
                "tracks": [{"artist": "Joy Oladokun", "song": "Raised By The Radio", "album": "", "time": "", "offsetSeconds": 0, "artwork": None}],
            },
            NOW - 86_400_000,
        )

        sp_opts = {}

        def fake_sp(**kwargs):
            sp_opts.update(kwargs)
            return [
                {"spinitronId": "23502027", "spinitronUrl": "https://spinitron.com/WOWD/pl/23502027/My-Tiny-Morning-Show", "date": "2026-02-04"}
            ]

        summary = sync_database(
            self.store,
            now=NOW,
            delay_ms=0,
            warn=lambda msg: None,
            deps={
                "fetch_mixcloud_episodes": lambda **kwargs: [thursday_upload],
                "fetch_spinitron_episodes": fake_sp,
                "fetch_episode_tracks": lambda slug, sp_id: {
                    "source": "mixcloud+spinitron",
                    "slug": slug,
                    "spinitronId": sp_id,
                    "spinitronUrl": f"https://spinitron.com/WOWD/pl/{sp_id}/My-Tiny-Morning-Show",
                    "description": "Enriched",
                    "tracks": [{"artist": "Joy Oladokun", "song": "Raised By The Radio", "album": "Proof of Life", "time": "8:00 AM", "offsetSeconds": 0, "artwork": None}],
                },
            },
        )

        self.assertEqual(sp_opts["stop_before_date"], "2026-02-02")
        self.assertEqual(summary["updatedEpisodes"], 1)
        self.assertEqual(summary["tracksFetched"], 1)

        episodes = self.store.get_episodes()
        self.assertEqual(episodes[0]["spinitronId"], "23502027")
        tracks = self.store.get_episode_tracks("my-favorite-songs-of-2026")
        self.assertEqual(tracks["source"], "mixcloud+spinitron")
        self.assertEqual(tracks["tracks"][0]["album"], "Proof of Life")


if __name__ == "__main__":
    unittest.main()
