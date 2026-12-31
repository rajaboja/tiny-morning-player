from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parent.parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline.db import create_store
from pipeline.env import load_dotenv
from pipeline.timestamp_validation import audit_tracklist_timestamps


def _format_track_label(item):
    if item["artist"] and item["song"]:
        return f"{item['artist']} — {item['song']}"
    return item["song"] or item["artist"] or "(untitled)"


def _format_lines(items, formatter):
    return "\n".join(f"  - {formatter(item)}" for item in items)


class DatabaseTimestampIntegrityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_dotenv(ROOT / ".env")
        with create_store(read_only=True) as store:
            episodes = store.get_episodes()
            all_tracks = store.get_all_episode_tracks()

        tracks_by_slug = {
            slug: [
                {
                    "position": idx,
                    "artist": t["artist"],
                    "song": t["song"],
                    "offsetSeconds": t["offsetSeconds"],
                }
                for idx, t in enumerate(data["tracks"])
            ]
            for slug, data in all_tracks.items()
        }
        total_tracks = sum(len(v) for v in tracks_by_slug.values())

        assert len(episodes) > 0, "Expected database to contain episodes"
        assert total_tracks > 0, "Expected database to contain tracks"

        cls.report = audit_tracklist_timestamps(episodes, tracks_by_slug)

    def test_no_mid_episode_zero_timestamps(self):
        items = self.report["midEpisodeZeros"]
        self.assertEqual(
            len(items),
            0,
            f"Found {len(items)} mid-episode zero timestamp(s):\n"
            + _format_lines(
                items,
                lambda x: f"{x['date'] or 'unknown'} {x['slug']} [pos {x['position']}] "
                f"offset=0s (prev={x['prevOffsetSeconds']}s) {_format_track_label(x)}",
            ),
        )

    def test_no_all_zero_tracklists(self):
        items = self.report["allZeroTracklists"]
        self.assertEqual(
            len(items),
            0,
            f"Found {len(items)} all-zero tracklist(s):\n"
            + _format_lines(
                items,
                lambda x: f"{x['date'] or 'unknown'} {x['slug']} ({x['trackCount']} tracks, all 0s)",
            ),
        )

    def test_monotonically_non_decreasing_track_timestamps(self):
        items = self.report["nonMonotonic"]
        self.assertEqual(
            len(items),
            0,
            f"Found {len(items)} non-monotonic track timestamp(s):\n"
            + _format_lines(
                items,
                lambda x: f"{x['date'] or 'unknown'} {x['slug']} [pos {x['position']}] "
                f"offset={x['offsetSeconds']}s < max={x['maxOffsetSeconds']}s "
                f"(prev={x['prevOffsetSeconds']}s) {_format_track_label(x)}",
            ),
        )

    def test_no_track_timestamps_past_episode_audio_length(self):
        items = self.report["pastAudioLength"]
        self.assertEqual(
            len(items),
            0,
            f"Found {len(items)} track timestamp(s) past audio_length:\n"
            + _format_lines(
                items,
                lambda x: f"{x['date'] or 'unknown'} {x['slug']} [pos {x['position']}] "
                f"offset={x['offsetSeconds']}s > audio_length={x['audioLength']}s {_format_track_label(x)}",
            ),
        )


if __name__ == "__main__":
    unittest.main()
