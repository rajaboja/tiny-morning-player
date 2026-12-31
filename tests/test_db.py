import io
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest import mock

from pipeline.db import TursoHttpBackend, create_store, resolve_db_config


class FakeHttpResponse:
    def __init__(self, body, status=200):
        self.status = status
        self._data = body.encode("utf-8") if isinstance(body, str) else body

    def read(self):
        return self._data

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


class DbConfigTests(unittest.TestCase):
    def test_prefers_explicit_url_and_falls_back_to_local_file_path(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(
                resolve_db_config(url="libsql://demo.turso.io", auth_token="tok"),
                {"url": "libsql://demo.turso.io", "auth_token": "tok"},
            )
            local = resolve_db_config(db_path="/tmp/custom-player.db")
            self.assertEqual(local["url"], "file:/tmp/custom-player.db")
            self.assertIsNone(local["auth_token"])


class SqliteStoreTests(unittest.TestCase):
    def setUp(self):
        self.store = create_store(url=":memory:")
        self.store.init()

    def tearDown(self):
        self.store.close()

    def test_archives_episodes_preserves_older_entries_and_spinitron_ids(self):
        self.store.save_episodes(
            [
                {
                    "slug": "ep-old",
                    "mixcloudKey": "/bob-boilen/ep-old/",
                    "mixcloudUrl": "https://www.mixcloud.com/bob-boilen/ep-old/",
                    "name": "Old Episode",
                    "date": "2025-12-01",
                    "audioLength": 3600,
                    "picture": "https://img/old.jpg",
                    "createdTime": "2025-12-01T15:00:00Z",
                    "spinitronId": "100",
                    "spinitronUrl": "https://spinitron.com/WOWD/pl/100/My-Tiny-Morning-Show",
                }
            ],
            1000,
        )
        self.store.save_episodes(
            [
                {
                    "slug": "ep-old",
                    "mixcloudKey": "/bob-boilen/ep-old/",
                    "mixcloudUrl": "https://www.mixcloud.com/bob-boilen/ep-old/",
                    "name": "Old Episode (Renamed)",
                    "date": "2025-12-01",
                    "audioLength": 3600,
                    "picture": None,
                    "createdTime": "2025-12-01T15:00:00Z",
                    "spinitronId": None,
                    "spinitronUrl": None,
                },
                {
                    "slug": "ep-new",
                    "mixcloudKey": "/bob-boilen/ep-new/",
                    "mixcloudUrl": "https://www.mixcloud.com/bob-boilen/ep-new/",
                    "name": "New Episode",
                    "date": "2026-01-10",
                    "audioLength": 7200,
                    "picture": "https://img/new.jpg",
                    "createdTime": "2026-01-10T15:00:00Z",
                    "spinitronId": "200",
                    "spinitronUrl": "https://spinitron.com/WOWD/pl/200/My-Tiny-Morning-Show",
                },
            ],
            2000,
        )

        self.assertEqual(self.store.get_episodes_synced_at(), 2000)
        episodes = self.store.get_episodes()
        self.assertEqual(len(episodes), 2)
        self.assertEqual(episodes[0]["slug"], "ep-new")
        self.assertEqual(episodes[1]["slug"], "ep-old")
        self.assertEqual(episodes[1]["name"], "Old Episode (Renamed)")
        self.assertEqual(episodes[1]["spinitronId"], "100")
        self.assertEqual(episodes[1]["picture"], "https://img/old.jpg")

    def test_archives_tracks_and_refuses_to_wipe_non_empty_tracks(self):
        self.assertIsNone(self.store.get_episode_tracks("missing"))

        self.store.save_episode_tracks(
            "ep-one",
            {
                "source": "mixcloud+spinitron",
                "spinitronId": "123",
                "spinitronUrl": "https://spinitron.com/WOWD/pl/123/My-Tiny-Morning-Show",
                "description": "Cozy Saturday",
                "tracks": [
                    {
                        "artist": "Miles",
                        "song": "So What",
                        "album": "Kind of Blue",
                        "time": "8:00 AM",
                        "offsetSeconds": 0,
                        "artwork": "https://art/1.jpg",
                    },
                    {
                        "artist": "Nina",
                        "song": "Feeling Good",
                        "album": "Spell",
                        "time": "8:05 AM",
                        "offsetSeconds": 300,
                        "artwork": None,
                    },
                ],
            },
            5000,
        )

        saved = self.store.get_episode_tracks("ep-one")
        self.assertEqual(saved["source"], "mixcloud+spinitron")
        self.assertEqual(saved["description"], "Cozy Saturday")
        self.assertEqual(saved["fetchedAt"], 5000)
        self.assertEqual(len(saved["tracks"]), 2)
        self.assertEqual(saved["tracks"][1]["offsetSeconds"], 300)

        self.store.save_episode_tracks(
            "ep-one",
            {
                "source": "spinitron",
                "description": "",
                "tracks": [],
            },
            6000,
        )

        after_empty = self.store.get_episode_tracks("ep-one")
        self.assertEqual(len(after_empty["tracks"]), 2)
        self.assertEqual(after_empty["source"], "mixcloud+spinitron")
        self.assertEqual(after_empty["description"], "Cozy Saturday")
        self.assertEqual(after_empty["fetchedAt"], 6000)

    def test_summarizes_tracklist_sync_states_and_bulk_fetches_all_tracks(self):
        self.assertEqual(len(self.store.get_tracklist_sync_states()), 0)

        self.store.save_episode_tracks(
            "ep-one",
            {
                "source": "mixcloud+spinitron",
                "spinitronId": "123",
                "spinitronUrl": "https://spinitron.com/WOWD/pl/123/My-Tiny-Morning-Show",
                "description": "Cozy Saturday",
                "tracks": [
                    {
                        "artist": "Miles",
                        "song": "So What",
                        "album": "Kind of Blue",
                        "time": "8:00 AM",
                        "offsetSeconds": 0,
                        "artwork": "https://art/1.jpg",
                    },
                    {
                        "artist": "Nina",
                        "song": "Feeling Good",
                        "album": "Spell",
                        "time": "8:05 AM",
                        "offsetSeconds": 300,
                        "artwork": None,
                    },
                ],
            },
            5000,
        )
        self.store.save_episode_tracks(
            "ep-empty",
            {
                "source": "spinitron",
                "spinitronId": None,
                "spinitronUrl": None,
                "description": "",
                "tracks": [],
            },
            5500,
        )

        states = self.store.get_tracklist_sync_states()
        self.assertEqual(len(states), 2)
        self.assertEqual(
            states["ep-one"],
            {
                "slug": "ep-one",
                "source": "mixcloud+spinitron",
                "spinitronId": "123",
                "trackCount": 2,
                "fetchedAt": 5000,
            },
        )
        self.assertEqual(
            states["ep-empty"],
            {
                "slug": "ep-empty",
                "source": "spinitron",
                "spinitronId": None,
                "trackCount": 0,
                "fetchedAt": 5500,
            },
        )

        all_tracks = self.store.get_all_episode_tracks()
        self.assertEqual(set(all_tracks.keys()), {"ep-one", "ep-empty"})
        self.assertEqual(len(all_tracks["ep-one"]["tracks"]), 2)
        self.assertEqual(all_tracks["ep-one"]["tracks"][1]["song"], "Feeling Good")
        self.assertEqual(all_tracks["ep-empty"]["tracks"], [])

    def test_persists_across_restarts_on_local_sqlite_file(self):
        tmp_dir = tempfile.mkdtemp(prefix="tmp-tiny-morning-")
        db_path = Path(tmp_dir) / "nested" / "app.db"
        try:
            with create_store(db_path=str(db_path)) as s1:
                s1.save_episodes(
                    [
                        {
                            "slug": "ep-disk",
                            "mixcloudKey": "/bob-boilen/ep-disk/",
                            "mixcloudUrl": "https://www.mixcloud.com/bob-boilen/ep-disk/",
                            "name": "Disk Show",
                            "date": "2026-01-10",
                            "audioLength": 3600,
                        }
                    ],
                    1000,
                )
                s1.save_episode_tracks(
                    "ep-disk",
                    {
                        "source": "mixcloud+spinitron",
                        "description": "Persisted show",
                        "tracks": [
                            {"artist": "Disk Artist", "song": "Disk Song", "album": "Disk LP", "offsetSeconds": 42}
                        ],
                    },
                    1000,
                )

            with create_store(db_path=str(db_path), read_only=True) as s2:
                episodes = s2.get_episodes()
                self.assertEqual(len(episodes), 1)
                self.assertEqual(episodes[0]["slug"], "ep-disk")
                tracks = s2.get_episode_tracks("ep-disk")
                self.assertEqual(len(tracks["tracks"]), 1)
                self.assertEqual(tracks["tracks"][0]["song"], "Disk Song")
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def test_supports_read_only_mode_without_running_write_schema_ddl(self):
        write_batches = 0

        class MockBackend:
            def batch(self, stmts, mode="write"):
                nonlocal write_batches
                if mode == "write":
                    write_batches += 1
                    raise RuntimeError("BLOCKED: SQL write operations are forbidden")
                return []

            def execute(self, sql, args=()):
                if "FROM episodes" in sql:
                    return [
                        {
                            "slug": "ep-ro",
                            "mixcloud_key": "/bob-boilen/ep-ro/",
                            "mixcloud_url": "https://www.mixcloud.com/bob-boilen/ep-ro/",
                            "name": "Read Only Show",
                            "date": "2026-01-10",
                            "audio_length": 3600,
                            "picture": None,
                            "created_time": None,
                            "spinitron_id": None,
                            "spinitron_url": None,
                        }
                    ]
                return []

            def close(self):
                pass

        with create_store(read_only=True, backend=MockBackend()) as reader:
            episodes = reader.get_episodes()
            self.assertEqual(write_batches, 0)
            self.assertEqual(len(episodes), 1)
            self.assertEqual(episodes[0]["slug"], "ep-ro")


class TursoHttpBackendTests(unittest.TestCase):
    def test_executes_query_against_v2_pipeline_with_hrana_encoding_and_decoding(self):
        captured = []

        def fake_urlopen(req, timeout=30):
            captured.append({
                "url": req.full_url,
                "headers": dict(req.header_items()),
                "body": json.loads(req.data.decode("utf-8")),
            })
            return FakeHttpResponse(
                json.dumps({
                    "results": [
                        {
                            "type": "ok",
                            "response": {
                                "type": "execute",
                                "result": {
                                    "cols": [{"name": "slug"}, {"name": "audio_length"}, {"name": "picture"}],
                                    "rows": [
                                        [
                                            {"type": "text", "value": "ep-remote"},
                                            {"type": "integer", "value": "3600"},
                                            {"type": "null"},
                                        ]
                                    ],
                                },
                            },
                        },
                        {"type": "ok", "response": {"type": "close"}},
                    ]
                })
            )

        backend = TursoHttpBackend("libsql://demo-org.turso.io", auth_token="secret-jwt", urlopen=fake_urlopen)
        rows = backend.execute("SELECT slug, audio_length, picture FROM episodes WHERE slug = ? AND audio_length > ?", ["ep-remote", 0])

        self.assertEqual(len(captured), 1)
        self.assertEqual(captured[0]["url"], "https://demo-org.turso.io/v2/pipeline")
        self.assertEqual(captured[0]["headers"].get("Authorization"), "Bearer secret-jwt")
        stmt = captured[0]["body"]["requests"][0]["stmt"]
        self.assertEqual(
            stmt["args"],
            [{"type": "text", "value": "ep-remote"}, {"type": "integer", "value": "0"}],
        )
        self.assertEqual(captured[0]["body"]["requests"][1], {"type": "close"})
        self.assertEqual(rows, [{"slug": "ep-remote", "audio_length": 3600, "picture": None}])

    def test_write_batch_wraps_statements_in_begin_commit_rollback(self):
        captured_bodies = []

        def fake_urlopen(req, timeout=30):
            captured_bodies.append(json.loads(req.data.decode("utf-8")))
            return FakeHttpResponse(
                json.dumps({
                    "results": [
                        {
                            "type": "ok",
                            "response": {
                                "type": "batch",
                                "result": {
                                    "step_results": [
                                        {"cols": [], "rows": []},
                                        {"cols": [], "rows": []},
                                        {"cols": [], "rows": []},
                                        {"cols": [], "rows": []},
                                        None,
                                    ],
                                    "step_errors": [None, None, None, None, None],
                                },
                            },
                        },
                        {"type": "ok", "response": {"type": "close"}},
                    ]
                })
            )

        backend = TursoHttpBackend("https://demo-org.turso.io", auth_token="tok", urlopen=fake_urlopen)
        res = backend.batch([
            ("INSERT INTO meta (key, value) VALUES (?, ?)", ["k1", "v1"]),
            ("INSERT INTO meta (key, value) VALUES (?, ?)", ["k2", None]),
        ], mode="write")

        self.assertEqual(len(res), 2)
        steps = captured_bodies[0]["requests"][0]["batch"]["steps"]
        self.assertEqual(steps[0]["stmt"]["sql"], "BEGIN")
        self.assertEqual(steps[1]["condition"], {"type": "ok", "step": 0})
        self.assertEqual(steps[2]["condition"], {"type": "ok", "step": 1})
        self.assertEqual(steps[2]["stmt"]["args"], [{"type": "text", "value": "k2"}, {"type": "null"}])
        self.assertEqual(steps[3]["stmt"]["sql"], "COMMIT")
        self.assertEqual(steps[4]["stmt"]["sql"], "ROLLBACK")
        self.assertEqual(steps[4]["condition"], {"type": "not", "cond": {"type": "ok", "step": 2}})

    def test_raises_on_pipeline_or_batch_step_errors(self):
        def error_urlopen(req, timeout=30):
            return FakeHttpResponse(
                json.dumps({
                    "results": [
                        {"type": "error", "error": {"message": "SQL logic error"}}
                    ]
                })
            )

        backend = TursoHttpBackend("libsql://demo.turso.io", urlopen=error_urlopen)
        with self.assertRaisesRegex(RuntimeError, "SQL logic error"):
            backend.execute("SELECT 1")

        def step_error_urlopen(req, timeout=30):
            return FakeHttpResponse(
                json.dumps({
                    "results": [
                        {
                            "type": "ok",
                            "response": {
                                "type": "batch",
                                "result": {
                                    "step_results": [None, None],
                                    "step_errors": [None, {"message": "UNIQUE constraint failed"}],
                                },
                            },
                        },
                        {"type": "ok", "response": {"type": "close"}},
                    ]
                })
            )

        backend2 = TursoHttpBackend("libsql://demo.turso.io", urlopen=step_error_urlopen)
        with self.assertRaisesRegex(RuntimeError, "UNIQUE constraint failed"):
            backend2.batch(["INSERT INTO meta VALUES ('a', 'b')"], mode="write")


if __name__ == "__main__":
    unittest.main()
