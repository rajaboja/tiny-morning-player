import json
import unittest

from pipeline.sources import (
    decode_html,
    fetch_episode_tracks,
    fetch_mixcloud_episodes,
    fetch_spinitron_episodes,
    get_mixcloud_tracklist,
    get_tracklist,
    iso_date_in_time_zone,
    match_spinitron_episode,
    normalize_match_key,
    parse_date_from_text,
)


class FakeResponse:
    def __init__(self, body, status=200):
        self.status = status
        self._data = body.encode("utf-8") if isinstance(body, str) else body

    def read(self):
        return self._data

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def json_response(data, status=200):
    return FakeResponse(json.dumps(data), status=status)


def html_response(html_str, status=200):
    return FakeResponse(html_str, status=status)


class SourcesParsingTests(unittest.TestCase):
    def test_decodes_html_entities_and_non_breaking_spaces(self):
        self.assertEqual(
            decode_html("Rock &amp; Roll &quot;Live&quot; &#39;26"),
            'Rock & Roll "Live" \'26',
        )
        self.assertEqual(
            decode_html("A&nbsp;B&#160;C\u202fD&#8212;E"),
            "A B C D—E",
        )
        self.assertEqual(decode_html(""), "")
        self.assertEqual(decode_html(None), "")

    def test_parses_dates_from_titles_slugs_compact_and_iso(self):
        self.assertEqual(parse_date_from_text("My Tiny Morning Show - January 3rd, 2026"), "2026-01-03")
        self.assertEqual(parse_date_from_text("my-tiny-morning-show-sept-14-2025"), "2025-09-14")
        self.assertEqual(parse_date_from_text("Episode 2026-02-28 Special"), "2026-02-28")
        self.assertEqual(parse_date_from_text("20260826 - My Tiny Morning Show - Host Bob Boilen"), "2026-08-26")
        self.assertEqual(parse_date_from_text("20260107 - My Tiny Morning Show"), "2026-01-07")
        self.assertEqual(parse_date_from_text("Occtober 7 2026 - My Tiny Morning Show"), "2026-10-07")
        self.assertIsNone(parse_date_from_text("Invalid 20261345 code"))
        self.assertIsNone(parse_date_from_text("No date here"))
        self.assertIsNone(parse_date_from_text(""))

    def test_converts_utc_to_eastern_dates_and_matches_spinitron_within_3_days(self):
        self.assertEqual(iso_date_in_time_zone("2026-12-17T01:17:10Z"), "2026-12-16")
        self.assertEqual(iso_date_in_time_zone("2026-07-16T00:35:47Z"), "2026-07-15")
        self.assertEqual(iso_date_in_time_zone("2026-12-16T15:00:00Z"), "2026-12-16")
        self.assertIsNone(iso_date_in_time_zone("invalid"))

        sp_by_date = {
            "2026-12-16": {"spinitronId": "23502027", "date": "2026-12-16"},
            "2026-06-24": {"spinitronId": "22000001", "date": "2026-06-24"},
        }
        self.assertEqual(match_spinitron_episode("2026-12-16", sp_by_date)["spinitronId"], "23502027")
        self.assertEqual(match_spinitron_episode("2026-12-17", sp_by_date)["spinitronId"], "23502027")
        self.assertEqual(match_spinitron_episode("2026-06-27", sp_by_date)["spinitronId"], "22000001")
        self.assertIsNone(match_spinitron_episode("2026-06-28", sp_by_date))

        # Does not steal a Spinitron playlist already assigned to another episode
        used_ids = {"23502027"}
        self.assertIsNone(match_spinitron_episode("2026-12-17", sp_by_date, used_ids=used_ids))

    def test_normalizes_song_match_keys(self):
        self.assertEqual(normalize_match_key("Don't Stop! (2026 Mix)"), "dontstop2026mix")
        self.assertEqual(normalize_match_key(""), "")


class SourcesFetchingTests(unittest.TestCase):
    def test_scrapes_spinitron_tracklist_and_skips_malformed_rows(self):
        with self.assertRaisesRegex(ValueError, "Invalid playlist ID"):
            get_tracklist("not-a-number")

        spinitron_html = """
          <html><body>
            <div class="description">Late &amp; <b>Great</b> Show</div>
            <table>
              <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Artist One&quot;,&quot;s&quot;:&quot;Song One&quot;,&quot;r&quot;:&quot;Album One&quot;,&quot;i&quot;:&quot;ISRC1&quot;}">
                <td class="spin-time">11:35\u202fPM</td>
                <td class="spin-art"><img src="https://art/one.jpg"></td>
              </tr>
              <tr class="spin-item" data-spin="not-valid-json">
                <td class="spin-time">11:40 PM</td>
              </tr>
              <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Artist Two&quot;,&quot;s&quot;:&quot;After Midnight&quot;,&quot;r&quot;:&quot;Album Two&quot;}">
                <td class="spin-time">12:15\u00a0AM</td>
                <td class="spin-art"></td>
              </tr>
            </table>
          </body></html>
        """

        result = get_tracklist("987654", urlopen=lambda req, timeout=30: html_response(spinitron_html))
        self.assertEqual(result["description"], "Late & Great Show")
        self.assertEqual(len(result["tracks"]), 2)
        self.assertEqual(
            result["tracks"][0],
            {
                "artist": "Artist One",
                "song": "Song One",
                "album": "Album One",
                "time": "11:35 PM",
                "offsetSeconds": 0,
                "artwork": "https://art/one.jpg",
            },
        )
        self.assertEqual(
            result["tracks"][1],
            {
                "artist": "Artist Two",
                "song": "After Midnight",
                "album": "Album Two",
                "time": "12:15 AM",
                "offsetSeconds": 2400,
                "artwork": None,
            },
        )

    def test_parses_mixcloud_graphql_track_sections_and_validates_slug(self):
        with self.assertRaisesRegex(ValueError, "Invalid Mixcloud slug"):
            get_mixcloud_tracklist("bad slug!")

        payload = {
            "data": {
                "cloudcastLookup": {
                    "name": "Show",
                    "description": "  Morning vibes  ",
                    "audioLength": 3600,
                    "sections": [
                        {"__typename": "ChapterSection", "chapter": "Intro"},
                        {"__typename": "TrackSection", "startSeconds": -5, "artistName": "A1", "songName": "S1"},
                        {"__typename": "TrackSection", "startSeconds": 180, "artistName": "A2", "songName": "S2"},
                        {"__typename": "TrackSection", "startSeconds": 200, "artistName": "", "songName": ""},
                    ],
                }
            }
        }
        mc = get_mixcloud_tracklist("valid-slug", urlopen=lambda req, timeout=30: json_response(payload))
        self.assertEqual(mc["description"], "Morning vibes")
        self.assertEqual(len(mc["tracks"]), 2)
        self.assertEqual(mc["tracks"][0]["offsetSeconds"], 0)
        self.assertEqual(mc["tracks"][1]["offsetSeconds"], 180)

    def test_keeps_mixcloud_primary_and_enriches_album_and_artwork_from_spinitron(self):
        def fake_urlopen(req, timeout=30):
            if "graphql" in req.full_url:
                return json_response({
                    "data": {
                        "cloudcastLookup": {
                            "name": "Show",
                            "description": "Mixcloud desc",
                            "audioLength": 3600,
                            "sections": [
                                {"__typename": "TrackSection", "startSeconds": 60, "artistName": "Artist A", "songName": "First Song"},
                                {"__typename": "TrackSection", "startSeconds": 185, "artistName": "Artist B", "songName": "Second Song!"},
                            ],
                        }
                    }
                })
            return html_response("""
                <table>
                  <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Artist A&quot;,&quot;s&quot;:&quot;First Song&quot;,&quot;r&quot;:&quot;First Album&quot;}">
                    <td class="spin-time">8:01 AM</td>
                    <td class="spin-art"><img src="https://art/a.jpg"></td>
                  </tr>
                  <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Artist B&quot;,&quot;s&quot;:&quot;Second Song&quot;,&quot;r&quot;:&quot;Second Album&quot;}">
                    <td class="spin-time">8:05 AM</td>
                    <td class="spin-art"><img src="https://art/b.jpg"></td>
                  </tr>
                  <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Extra&quot;,&quot;s&quot;:&quot;Spinitron Only Song&quot;,&quot;r&quot;:&quot;Extra LP&quot;}">
                    <td class="spin-time">8:10 AM</td>
                  </tr>
                </table>
            """)

        merged = fetch_episode_tracks("ep-merged", "11111", urlopen=fake_urlopen)
        self.assertEqual(merged["source"], "mixcloud+spinitron")
        self.assertEqual(merged["description"], "Mixcloud desc")
        self.assertEqual(len(merged["tracks"]), 2)
        self.assertEqual(merged["tracks"][0]["offsetSeconds"], 60)
        self.assertEqual(merged["tracks"][0]["album"], "First Album")
        self.assertEqual(merged["tracks"][0]["artwork"], "https://art/a.jpg")
        self.assertEqual(merged["tracks"][0]["time"], "")
        self.assertEqual(merged["tracks"][1]["offsetSeconds"], 185)
        self.assertEqual(merged["tracks"][1]["album"], "Second Album")
        self.assertEqual(merged["tracks"][1]["artwork"], "https://art/b.jpg")
        self.assertEqual(merged["tracks"][1]["time"], "")

    def test_falls_back_to_spinitron_timestamps_when_all_zero_or_empty_and_clamps(self):
        def fake_urlopen_all_zero(req, timeout=30):
            if "graphql" in req.full_url:
                return json_response({
                    "data": {
                        "cloudcastLookup": {
                            "name": "Show",
                            "description": "Zero-ts show",
                            "audioLength": 600,
                            "sections": [
                                {"__typename": "TrackSection", "startSeconds": 0, "artistName": "Yana", "songName": "All Alone"},
                                {"__typename": "TrackSection", "startSeconds": 0, "artistName": "Gorillaz", "songName": "The Mountain"},
                                {"__typename": "TrackSection", "startSeconds": 0, "artistName": "Closer", "songName": "Late Encore"},
                            ],
                        }
                    }
                })
            return html_response("""
                <div>8:00 AM – 10:00 AM</div>
                <table>
                  <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Yana&quot;,&quot;s&quot;:&quot;All Alone&quot;,&quot;r&quot;:&quot;Live LP&quot;}">
                    <td class="spin-time"><a href="?sp=1">8:01\u202fAM</a></td>
                  </tr>
                  <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Gorillaz&quot;,&quot;s&quot;:&quot;The Mountain (feat. Dennis Hopper)&quot;,&quot;r&quot;:&quot;Mountain LP&quot;}">
                    <td class="spin-time"><a href="?sp=2">8:05\u202fAM</a></td>
                  </tr>
                  <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Closer&quot;,&quot;s&quot;:&quot;Late Encore&quot;,&quot;r&quot;:&quot;Final LP&quot;}">
                    <td class="spin-time"><a href="?sp=3">8:15\u202fAM</a></td>
                  </tr>
                </table>
            """)

        recovered = fetch_episode_tracks("ep-all-zero", "44444", urlopen=fake_urlopen_all_zero)
        self.assertEqual(recovered["source"], "mixcloud+spinitron")
        self.assertEqual(len(recovered["tracks"]), 3)
        self.assertEqual(recovered["tracks"][0]["offsetSeconds"], 60)
        self.assertEqual(recovered["tracks"][1]["offsetSeconds"], 300)
        self.assertEqual(recovered["tracks"][1]["album"], "Mountain LP")
        self.assertEqual(recovered["tracks"][2]["offsetSeconds"], 600)

        def fake_urlopen_empty_mc(req, timeout=30):
            if "graphql" in req.full_url:
                return json_response({
                    "data": {
                        "cloudcastLookup": {
                            "name": "Empty MC Show",
                            "description": "",
                            "audioLength": 6432,
                            "sections": [],
                        }
                    }
                })
            return html_response("""
                <div>8:00 AM – 10:00 AM</div>
                <table>
                  <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Opener&quot;,&quot;s&quot;:&quot;First&quot;,&quot;r&quot;:&quot;LP1&quot;}">
                    <td class="spin-time">8:00 AM</td>
                  </tr>
                  <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Stones&quot;,&quot;s&quot;:&quot;In The Stars&quot;,&quot;r&quot;:&quot;LP2&quot;}">
                    <td class="spin-time">9:53 AM</td>
                  </tr>
                </table>
            """)

        sp_fallback = fetch_episode_tracks("ep-empty-mc", "55555", urlopen=fake_urlopen_empty_mc)
        self.assertEqual(sp_fallback["source"], "spinitron")
        self.assertEqual(len(sp_fallback["tracks"]), 2)
        self.assertEqual(sp_fallback["tracks"][0]["offsetSeconds"], 0)
        self.assertEqual(sp_fallback["tracks"][1]["offsetSeconds"], 6432)

    def test_uses_mixcloud_when_spinitron_fails_and_raises_when_mixcloud_fails(self):
        def fake_sp_down(req, timeout=30):
            if "graphql" in req.full_url:
                return json_response({
                    "data": {
                        "cloudcastLookup": {
                            "name": "Show",
                            "description": "MC only",
                            "audioLength": 1800,
                            "sections": [
                                {"__typename": "TrackSection", "startSeconds": 10, "artistName": "Solo", "songName": "Track"}
                            ],
                        }
                    }
                })
            return FakeResponse("down", status=503)

        mc_only = fetch_episode_tracks("mc-only", "22222", urlopen=fake_sp_down)
        self.assertEqual(mc_only["source"], "mixcloud")
        self.assertEqual(len(mc_only["tracks"]), 1)

        def fake_mc_down(req, timeout=30):
            if "graphql" in req.full_url:
                return FakeResponse("down", status=500)
            return html_response("""
                <table>
                  <tr class="spin-item" data-spin="{&quot;a&quot;:&quot;Spin Artist&quot;,&quot;s&quot;:&quot;Spin Song&quot;,&quot;r&quot;:&quot;Spin Album&quot;}">
                    <td class="spin-time">8:02 AM</td>
                  </tr>
                </table>
            """)

        with self.assertRaisesRegex(RuntimeError, "Failed to load tracklist from Mixcloud"):
            fetch_episode_tracks("mc-down", "33333", urlopen=fake_mc_down)

    def test_stops_mixcloud_pagination_when_known_slug_encountered(self):
        requested_urls = []

        def fake_urlopen(req, timeout=30):
            requested_urls.append(req.full_url)
            if "page=2" not in req.full_url:
                return json_response({
                    "data": [
                        {
                            "key": "/bob-boilen/ep-new/",
                            "url": "https://www.mixcloud.com/bob-boilen/ep-new/",
                            "name": "My Tiny Morning Show - Feb 4, 2026",
                            "slug": "ep-new",
                            "audio_length": 7200,
                            "pictures": {"large": "https://img/new.jpg"},
                            "created_time": "2026-02-05T15:00:00Z",
                        },
                        {
                            "key": "/bob-boilen/ep-known/",
                            "url": "https://www.mixcloud.com/bob-boilen/ep-known/",
                            "name": "My Tiny Morning Show - Jan 28, 2026",
                            "slug": "ep-known",
                            "audio_length": 7200,
                            "pictures": {"large": "https://img/known.jpg"},
                            "created_time": "2026-01-29T15:00:00Z",
                        },
                    ],
                    "paging": {"next": "https://api.mixcloud.com/bob-boilen/cloudcasts/?page=2"},
                })
            raise AssertionError("Should not fetch page 2 when known slug was seen on page 1")

        items = fetch_mixcloud_episodes(max_pages=3, known_slugs={"ep-known"}, urlopen=fake_urlopen)
        self.assertEqual(len(requested_urls), 1)
        self.assertEqual([e["slug"] for e in items], ["ep-new", "ep-known"])

    def test_stops_spinitron_pagination_once_stop_before_date_is_reached(self):
        requested_urls = []

        def fake_urlopen(req, timeout=30):
            requested_urls.append(req.full_url)
            if "page=2" not in req.full_url:
                return html_response("""
                    <div>
                      <a href="/WOWD/pl/3001/My-Tiny-Morning-Show">Show</a><span>Feb 4, 2026</span>
                      <a href="/WOWD/pl/3000/My-Tiny-Morning-Show">Show</a><span>Jan 28, 2026</span>
                    </div>
                """)
            raise AssertionError("Should not fetch page 2 once stopBeforeDate is reached")

        items = fetch_spinitron_episodes(max_pages=3, stop_before_date="2026-01-28", urlopen=fake_urlopen)
        self.assertEqual(len(requested_urls), 1)
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["spinitronId"], "3001")


if __name__ == "__main__":
    unittest.main()
