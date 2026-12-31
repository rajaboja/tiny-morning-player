import unittest

from pipeline.timestamp_validation import (
    audit_tracklist_timestamps,
    find_episode_timestamp_issues,
)


class TimestampValidationTests(unittest.TestCase):
    EPISODE = {
        "slug": "ep-valid",
        "date": "2026-03-18",
        "name": "Valid Show",
        "audioLength": 3600,
    }

    def test_passes_valid_monotonic_timestamps_within_audio_length(self):
        issues = find_episode_timestamp_issues(
            self.EPISODE,
            [
                {"position": 0, "artist": "A", "song": "Intro", "offsetSeconds": 0},
                {"position": 1, "artist": "B", "song": "Second", "offsetSeconds": 300},
                {"position": 2, "artist": "C", "song": "Third", "offsetSeconds": 3600},
            ],
        )
        self.assertFalse(issues["allZeroTracklist"])
        self.assertEqual(issues["midEpisodeZeros"], [])
        self.assertEqual(issues["nonMonotonic"], [])
        self.assertEqual(issues["pastAudioLength"], [])

    def test_allows_empty_tracklists_and_single_track_at_zero(self):
        self.assertEqual(
            find_episode_timestamp_issues(self.EPISODE, []),
            {
                "midEpisodeZeros": [],
                "allZeroTracklist": False,
                "nonMonotonic": [],
                "pastAudioLength": [],
            },
        )
        single = find_episode_timestamp_issues(
            self.EPISODE,
            [{"position": 0, "artist": "A", "song": "Only Song", "offsetSeconds": 0}],
        )
        self.assertFalse(single["allZeroTracklist"])
        self.assertEqual(single["midEpisodeZeros"], [])
        self.assertEqual(single["nonMonotonic"], [])
        self.assertEqual(single["pastAudioLength"], [])

    def test_flags_mid_episode_zeros_and_consecutive_zero_drops(self):
        issues = find_episode_timestamp_issues(
            self.EPISODE,
            [
                {"position": 0, "artist": "A", "song": "Start", "offsetSeconds": 0},
                {"position": 1, "artist": "B", "song": "Zero After Zero", "offsetSeconds": 0},
                {"position": 2, "artist": "C", "song": "Valid Mid", "offsetSeconds": 300},
                {"position": 3, "artist": "D", "song": "Drop One", "offsetSeconds": 0},
                {"position": 4, "artist": "E", "song": "Drop Two", "offsetSeconds": 0},
                {"position": 5, "artist": "F", "song": "Resumed", "offsetSeconds": 1080},
            ],
        )
        self.assertFalse(issues["allZeroTracklist"])
        self.assertEqual([x["position"] for x in issues["midEpisodeZeros"]], [1, 3, 4])
        self.assertEqual(
            [
                {
                    "position": x["position"],
                    "offsetSeconds": x["offsetSeconds"],
                    "maxOffsetSeconds": x["maxOffsetSeconds"],
                }
                for x in issues["nonMonotonic"]
            ],
            [
                {"position": 3, "offsetSeconds": 0, "maxOffsetSeconds": 300},
                {"position": 4, "offsetSeconds": 0, "maxOffsetSeconds": 300},
            ],
        )

    def test_flags_all_zero_multi_track_without_duplicating_as_mid_episode_zeros(self):
        issues = find_episode_timestamp_issues(
            self.EPISODE,
            [
                {"position": 0, "artist": "A", "song": "One", "offsetSeconds": 0},
                {"position": 1, "artist": "B", "song": "Two", "offsetSeconds": 0},
                {"position": 2, "artist": "C", "song": "Three", "offsetSeconds": 0},
            ],
        )
        self.assertTrue(issues["allZeroTracklist"])
        self.assertEqual(issues["midEpisodeZeros"], [])
        self.assertEqual(issues["nonMonotonic"], [])

    def test_flags_non_zero_regressions_in_order(self):
        issues = find_episode_timestamp_issues(
            self.EPISODE,
            [
                {"position": 0, "artist": "A", "song": "One", "offsetSeconds": 120},
                {"position": 1, "artist": "B", "song": "Two", "offsetSeconds": 600},
                {"position": 2, "artist": "C", "song": "Out Of Order", "offsetSeconds": 450},
                {"position": 3, "artist": "D", "song": "Still Behind", "offsetSeconds": 500},
                {"position": 4, "artist": "E", "song": "Back On Track", "offsetSeconds": 900},
            ],
        )
        self.assertEqual(
            [
                {
                    "position": x["position"],
                    "offsetSeconds": x["offsetSeconds"],
                    "prevOffsetSeconds": x["prevOffsetSeconds"],
                    "maxOffsetSeconds": x["maxOffsetSeconds"],
                }
                for x in issues["nonMonotonic"]
            ],
            [
                {"position": 2, "offsetSeconds": 450, "prevOffsetSeconds": 600, "maxOffsetSeconds": 600},
                {"position": 3, "offsetSeconds": 500, "prevOffsetSeconds": 450, "maxOffsetSeconds": 600},
            ],
        )

    def test_flags_timestamps_past_audio_length_and_skips_when_zero(self):
        issues = find_episode_timestamp_issues(
            self.EPISODE,
            [
                {"position": 0, "artist": "A", "song": "One", "offsetSeconds": 0},
                {"position": 1, "artist": "B", "song": "Over", "offsetSeconds": 3601},
            ],
        )
        self.assertEqual(
            issues["pastAudioLength"],
            [
                {
                    "slug": "ep-valid",
                    "date": "2026-03-18",
                    "position": 1,
                    "offsetSeconds": 3601,
                    "audioLength": 3600,
                    "artist": "B",
                    "song": "Over",
                }
            ],
        )

        unknown_length = find_episode_timestamp_issues(
            {**self.EPISODE, "audioLength": 0},
            [
                {"position": 0, "artist": "A", "song": "One", "offsetSeconds": 0},
                {"position": 1, "artist": "B", "song": "High", "offsetSeconds": 9999},
            ],
        )
        self.assertEqual(unknown_length["pastAudioLength"], [])

    def test_audit_aggregates_all_four_categories_and_skips_empty_tracklists(self):
        episodes = [
            {"slug": "ep-clean", "date": "2026-04-01", "name": "Clean", "audioLength": 3600},
            {"slug": "ep-empty", "date": "2026-03-25", "name": "Empty", "audioLength": 3600},
            {"slug": "ep-all-zero", "date": "2026-03-18", "name": "All Zero", "audioLength": 3600},
            {"slug": "ep-broken", "date": "2026-03-11", "name": "Broken", "audioLength": 1000},
        ]
        tracks_by_slug = {
            "ep-clean": [
                {"position": 0, "artist": "A", "song": "S1", "offsetSeconds": 0},
                {"position": 1, "artist": "B", "song": "S2", "offsetSeconds": 200},
            ],
            "ep-all-zero": [
                {"position": 0, "artist": "A", "song": "Z1", "offsetSeconds": 0},
                {"position": 1, "artist": "B", "song": "Z2", "offsetSeconds": 0},
            ],
            "ep-broken": [
                {"position": 0, "artist": "A", "song": "Start", "offsetSeconds": 100},
                {"position": 1, "artist": "B", "song": "Zero Mid", "offsetSeconds": 0},
                {"position": 2, "artist": "C", "song": "Too Late", "offsetSeconds": 1200},
            ],
        }

        report = audit_tracklist_timestamps(episodes, tracks_by_slug)
        self.assertEqual(report["episodesChecked"], 3)
        self.assertEqual(report["tracksChecked"], 7)
        self.assertEqual(len(report["allZeroTracklists"]), 1)
        self.assertEqual(report["allZeroTracklists"][0]["slug"], "ep-all-zero")
        self.assertEqual(report["allZeroTracklists"][0]["trackCount"], 2)
        self.assertEqual(len(report["midEpisodeZeros"]), 1)
        self.assertEqual(report["midEpisodeZeros"][0]["song"], "Zero Mid")
        self.assertEqual(len(report["nonMonotonic"]), 1)
        self.assertEqual(report["nonMonotonic"][0]["song"], "Zero Mid")
        self.assertEqual(len(report["pastAudioLength"]), 1)
        self.assertEqual(report["pastAudioLength"][0]["song"], "Too Late")


if __name__ == "__main__":
    unittest.main()
