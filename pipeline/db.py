import base64
import json
import os
import sqlite3
import time
import urllib.error
import urllib.request

SCHEMA_STATEMENTS = [
    """CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS episodes (
      slug TEXT PRIMARY KEY,
      mixcloud_key TEXT NOT NULL,
      mixcloud_url TEXT NOT NULL,
      name TEXT NOT NULL,
      date TEXT,
      audio_length INTEGER NOT NULL DEFAULT 0,
      picture TEXT,
      created_time TEXT,
      spinitron_id TEXT,
      spinitron_url TEXT,
      updated_at INTEGER NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_episodes_date ON episodes(date DESC, created_time DESC)",
    """CREATE TABLE IF NOT EXISTS episode_tracklists (
      slug TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      spinitron_id TEXT,
      spinitron_url TEXT,
      description TEXT NOT NULL DEFAULT '',
      fetched_at INTEGER NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS idx_episode_tracklists_spinitron_id ON episode_tracklists(spinitron_id)",
    """CREATE TABLE IF NOT EXISTS tracks (
      episode_slug TEXT NOT NULL,
      position INTEGER NOT NULL,
      artist TEXT NOT NULL DEFAULT '',
      song TEXT NOT NULL DEFAULT '',
      album TEXT NOT NULL DEFAULT '',
      isrc TEXT NOT NULL DEFAULT '',
      time TEXT NOT NULL DEFAULT '',
      offset_seconds INTEGER NOT NULL DEFAULT 0,
      artwork TEXT,
      PRIMARY KEY (episode_slug, position)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist)",
    "CREATE INDEX IF NOT EXISTS idx_tracks_song ON tracks(song)",
]


def _now_ms():
    return int(time.time() * 1000)


def resolve_db_config(url=None, auth_token=None, db_path=None):
    if url is not None:
        raw_url = url
    elif db_path is not None:
        raw_url = ""
    else:
        raw_url = os.environ.get("TURSO_DATABASE_URL", "")

    if raw_url:
        token = auth_token if auth_token is not None else (os.environ.get("TURSO_AUTH_TOKEN") or None)
        return {"url": raw_url, "auth_token": token}

    resolved_path = os.path.abspath(
        db_path
        if db_path is not None
        else os.environ.get("DB_PATH") or os.path.join(os.getcwd(), "data", "tiny-morning-player.db")
    )
    return {"url": f"file:{resolved_path}", "auth_token": None}


def _normalize_statement(stmt):
    if isinstance(stmt, str):
        return stmt, []
    if isinstance(stmt, dict):
        return stmt["sql"], list(stmt.get("args") or [])
    return stmt[0], list(stmt[1])


def _encode_hrana_arg(value):
    if value is None:
        return {"type": "null"}
    if isinstance(value, bool):
        return {"type": "integer", "value": "1" if value else "0"}
    if isinstance(value, int):
        return {"type": "integer", "value": str(value)}
    if isinstance(value, float):
        return {"type": "float", "value": value}
    if isinstance(value, (bytes, bytearray)):
        return {"type": "blob", "base64": base64.b64encode(bytes(value)).decode("ascii")}
    return {"type": "text", "value": str(value)}


def _decode_hrana_value(cell):
    cell_type = cell.get("type")
    if cell_type == "null":
        return None
    if cell_type == "integer":
        return int(cell["value"])
    if cell_type == "float":
        return float(cell["value"])
    if cell_type == "blob":
        return base64.b64decode(cell["base64"])
    return cell.get("value")


def _decode_hrana_rows(result):
    cols = [c["name"] for c in result.get("cols") or []]
    rows = []
    for raw_row in result.get("rows") or []:
        rows.append({col: _decode_hrana_value(cell) for col, cell in zip(cols, raw_row)})
    return rows


def _to_http_url(raw_url):
    if raw_url.startswith("libsql://"):
        base = "https://" + raw_url[len("libsql://"):]
    elif raw_url.startswith("http://") or raw_url.startswith("https://"):
        base = raw_url
    else:
        raise ValueError(f"Unsupported remote database URL: {raw_url}")
    return base.rstrip("/") + "/v2/pipeline"


class SqliteBackend:
    def __init__(self, url, read_only=False):
        self.url = url
        self.read_only = bool(read_only)
        self._conn = None

    def _connect(self):
        if self._conn is not None:
            return self._conn
        if self.url in (":memory:", "file::memory:"):
            self._conn = sqlite3.connect(":memory:", isolation_level=None)
        else:
            file_path = self.url[len("file:"):] if self.url.startswith("file:") else self.url
            if self.read_only:
                uri = f"file:{urllib.request.pathname2url(os.path.abspath(file_path))}?mode=ro"
                self._conn = sqlite3.connect(uri, uri=True, isolation_level=None)
            else:
                parent = os.path.dirname(os.path.abspath(file_path))
                if parent:
                    os.makedirs(parent, exist_ok=True)
                self._conn = sqlite3.connect(file_path, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        return self._conn

    def execute(self, sql, args=()):
        conn = self._connect()
        cur = conn.execute(sql, list(args))
        if cur.description is None:
            return []
        return [dict(row) for row in cur.fetchall()]

    def batch(self, statements, mode="write"):
        if not statements:
            return []
        conn = self._connect()
        results = []
        if mode == "write":
            conn.execute("BEGIN")
            try:
                for stmt in statements:
                    sql, args = _normalize_statement(stmt)
                    cur = conn.execute(sql, args)
                    results.append([dict(r) for r in cur.fetchall()] if cur.description else [])
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise
        else:
            for stmt in statements:
                sql, args = _normalize_statement(stmt)
                cur = conn.execute(sql, args)
                results.append([dict(r) for r in cur.fetchall()] if cur.description else [])
        return results

    def close(self):
        if self._conn is not None:
            self._conn.close()
            self._conn = None


class TursoHttpBackend:
    def __init__(self, url, auth_token=None, timeout=30, urlopen=None):
        self.endpoint = _to_http_url(url)
        self.auth_token = auth_token
        self.timeout = timeout
        self._urlopen = urlopen or urllib.request.urlopen

    def _post_pipeline(self, requests):
        body = json.dumps({"requests": requests}).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "User-Agent": "tiny-morning-player/1.0",
        }
        if self.auth_token:
            headers["Authorization"] = f"Bearer {self.auth_token}"
        req = urllib.request.Request(self.endpoint, data=body, headers=headers, method="POST")
        try:
            with self._urlopen(req, timeout=self.timeout) as resp:
                status = getattr(resp, "status", 200)
                raw = resp.read().decode("utf-8")
        except urllib.error.HTTPError as err:
            detail = err.read().decode("utf-8", errors="replace") if err.fp else ""
            raise RuntimeError(f"Turso HTTP error {err.code}: {detail}") from err

        if status < 200 or status >= 300:
            raise RuntimeError(f"Turso HTTP error {status}: {raw}")

        payload = json.loads(raw)
        results = payload.get("results") or []
        for item in results:
            if item.get("type") == "error":
                err_info = item.get("error") or {}
                raise RuntimeError(f"Turso pipeline error: {err_info.get('message', 'unknown error')}")
        return results

    def _make_stmt(self, sql, args=()):
        stmt = {"sql": sql}
        if args:
            stmt["args"] = [_encode_hrana_arg(a) for a in args]
        return stmt

    def execute(self, sql, args=()):
        results = self._post_pipeline([
            {"type": "execute", "stmt": self._make_stmt(sql, args)},
            {"type": "close"},
        ])
        exec_resp = results[0]["response"]["result"]
        return _decode_hrana_rows(exec_resp)

    def batch(self, statements, mode="write"):
        if not statements:
            return []
        normalized = [_normalize_statement(s) for s in statements]
        if mode == "write":
            steps = [{"stmt": {"sql": "BEGIN"}}]
            for idx, (sql, args) in enumerate(normalized, start=1):
                steps.append({
                    "condition": {"type": "ok", "step": idx - 1},
                    "stmt": self._make_stmt(sql, args),
                })
            last_user_step = len(normalized)
            steps.append({
                "condition": {"type": "ok", "step": last_user_step},
                "stmt": {"sql": "COMMIT"},
            })
            steps.append({
                "condition": {"type": "not", "cond": {"type": "ok", "step": last_user_step}},
                "stmt": {"sql": "ROLLBACK"},
            })
            results = self._post_pipeline([
                {"type": "batch", "batch": {"steps": steps}},
                {"type": "close"},
            ])
            batch_result = results[0]["response"]["result"]
            step_errors = batch_result.get("step_errors") or []
            for err_info in step_errors:
                if err_info:
                    raise RuntimeError(f"Turso batch error: {err_info.get('message', 'unknown error')}")
            step_results = batch_result.get("step_results") or []
            return [
                _decode_hrana_rows(sr) if sr else []
                for sr in step_results[1 : 1 + len(normalized)]
            ]

        pipeline_reqs = [
            {"type": "execute", "stmt": self._make_stmt(sql, args)}
            for sql, args in normalized
        ]
        pipeline_reqs.append({"type": "close"})
        results = self._post_pipeline(pipeline_reqs)
        return [
            _decode_hrana_rows(res["response"]["result"])
            for res in results[: len(normalized)]
        ]

    def close(self):
        return None


def _is_remote_url(url):
    return url.startswith("libsql://") or url.startswith("http://") or url.startswith("https://")


def _map_episode_row(row):
    return {
        "mixcloudKey": row["mixcloud_key"],
        "mixcloudUrl": row["mixcloud_url"],
        "name": row["name"],
        "slug": row["slug"],
        "date": row["date"] or None,
        "audioLength": int(row["audio_length"] or 0),
        "picture": row["picture"] or None,
        "createdTime": row["created_time"] or None,
        "spinitronId": row["spinitron_id"] or None,
        "spinitronUrl": row["spinitron_url"] or None,
    }


def _map_track_row(row):
    track = {
        "artist": row["artist"] or "",
        "song": row["song"] or "",
        "album": row["album"] or "",
        "time": row["time"] or "",
        "offsetSeconds": int(row["offset_seconds"] or 0),
        "artwork": row["artwork"] or None,
    }
    if row.get("isrc"):
        track["isrc"] = row["isrc"]
    return track


class Store:
    def __init__(self, url=None, auth_token=None, db_path=None, read_only=False, backend=None):
        self.config = resolve_db_config(url=url, auth_token=auth_token, db_path=db_path)
        self.read_only = bool(read_only)
        self._injected_backend = backend
        self._backend = None
        self._initialized = False

    def _ensure_init(self):
        if self._initialized and self._backend is not None:
            return self._backend
        if self._injected_backend is not None:
            backend = self._injected_backend
        elif _is_remote_url(self.config["url"]):
            backend = TursoHttpBackend(self.config["url"], auth_token=self.config["auth_token"])
        else:
            backend = SqliteBackend(self.config["url"], read_only=self.read_only)

        if not self.read_only:
            try:
                backend.execute("PRAGMA foreign_keys = ON")
            except Exception:
                pass
            backend.batch(SCHEMA_STATEMENTS, "write")

        self._backend = backend
        self._initialized = True
        return backend

    def init(self):
        self._ensure_init()

    def close(self):
        if self._backend is not None:
            self._backend.close()
            self._backend = None
            self._initialized = False

    def __enter__(self):
        self.init()
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()

    def get_episodes_synced_at(self):
        db = self._ensure_init()
        rows = db.execute("SELECT value FROM meta WHERE key = 'episodes_last_synced_at'")
        if not rows:
            return 0
        try:
            return int(rows[0]["value"])
        except (TypeError, ValueError):
            return 0

    def get_episodes(self):
        db = self._ensure_init()
        rows = db.execute(
            """
            SELECT slug, mixcloud_key, mixcloud_url, name, date, audio_length,
                   picture, created_time, spinitron_id, spinitron_url
            FROM episodes
            ORDER BY COALESCE(date, '') DESC, COALESCE(created_time, '') DESC, slug ASC
            """
        )
        return [_map_episode_row(r) for r in rows]

    def save_episodes(self, episodes, synced_at=None):
        db = self._ensure_init()
        ts = _now_ms() if synced_at is None else int(synced_at)
        statements = []
        for ep in episodes:
            if not ep or not ep.get("slug"):
                continue
            statements.append((
                """
                INSERT INTO episodes (
                  slug, mixcloud_key, mixcloud_url, name, date, audio_length,
                  picture, created_time, spinitron_id, spinitron_url, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(slug) DO UPDATE SET
                  mixcloud_key = excluded.mixcloud_key,
                  mixcloud_url = excluded.mixcloud_url,
                  name = excluded.name,
                  date = COALESCE(excluded.date, episodes.date),
                  audio_length = CASE WHEN excluded.audio_length > 0 THEN excluded.audio_length ELSE episodes.audio_length END,
                  picture = COALESCE(excluded.picture, episodes.picture),
                  created_time = COALESCE(excluded.created_time, episodes.created_time),
                  spinitron_id = COALESCE(excluded.spinitron_id, episodes.spinitron_id),
                  spinitron_url = COALESCE(excluded.spinitron_url, episodes.spinitron_url),
                  updated_at = excluded.updated_at
                """,
                [
                    ep["slug"],
                    ep.get("mixcloudKey") or "",
                    ep.get("mixcloudUrl") or "",
                    ep.get("name") or "",
                    ep.get("date") or None,
                    int(ep.get("audioLength") or 0),
                    ep.get("picture") or None,
                    ep.get("createdTime") or None,
                    ep.get("spinitronId") or None,
                    ep.get("spinitronUrl") or None,
                    ts,
                ],
            ))
        statements.append((
            """
            INSERT INTO meta (key, value) VALUES ('episodes_last_synced_at', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            [str(ts)],
        ))
        db.batch(statements, "write")

    def get_episode_tracks(self, slug):
        db = self._ensure_init()
        meta_rows = db.execute(
            """
            SELECT slug, source, spinitron_id, spinitron_url, description, fetched_at
            FROM episode_tracklists
            WHERE slug = ?
            """,
            [slug],
        )
        if not meta_rows:
            return None
        meta_row = meta_rows[0]
        track_rows = db.execute(
            """
            SELECT artist, song, album, isrc, time, offset_seconds, artwork
            FROM tracks
            WHERE episode_slug = ?
            ORDER BY position ASC
            """,
            [slug],
        )
        return {
            "source": meta_row["source"],
            "slug": meta_row["slug"],
            "spinitronId": meta_row["spinitron_id"] or None,
            "spinitronUrl": meta_row["spinitron_url"] or None,
            "description": meta_row["description"] or "",
            "tracks": [_map_track_row(r) for r in track_rows],
            "fetchedAt": int(meta_row["fetched_at"] or 0),
        }

    def get_all_episode_tracks(self):
        db = self._ensure_init()
        meta_rows = db.execute(
            """
            SELECT slug, source, spinitron_id, spinitron_url, description, fetched_at
            FROM episode_tracklists
            """
        )
        track_rows = db.execute(
            """
            SELECT episode_slug, position, artist, song, album, isrc, time, offset_seconds, artwork
            FROM tracks
            ORDER BY episode_slug ASC, position ASC
            """
        )
        tracks_by_slug = {}
        for row in track_rows:
            tracks_by_slug.setdefault(row["episode_slug"], []).append(_map_track_row(row))

        result = {}
        for meta_row in meta_rows:
            slug = meta_row["slug"]
            result[slug] = {
                "source": meta_row["source"],
                "slug": slug,
                "spinitronId": meta_row["spinitron_id"] or None,
                "spinitronUrl": meta_row["spinitron_url"] or None,
                "description": meta_row["description"] or "",
                "tracks": tracks_by_slug.get(slug, []),
                "fetchedAt": int(meta_row["fetched_at"] or 0),
            }
        return result

    def get_tracklist_sync_states(self):
        db = self._ensure_init()
        rows = db.execute(
            """
            SELECT
              et.slug,
              et.source,
              et.spinitron_id,
              et.fetched_at,
              COUNT(t.position) AS track_count
            FROM episode_tracklists et
            LEFT JOIN tracks t ON t.episode_slug = et.slug
            GROUP BY et.slug, et.source, et.spinitron_id, et.fetched_at
            """
        )
        states = {}
        for row in rows:
            states[row["slug"]] = {
                "slug": row["slug"],
                "source": row["source"],
                "spinitronId": row["spinitron_id"] or None,
                "trackCount": int(row["track_count"] or 0),
                "fetchedAt": int(row["fetched_at"] or 0),
            }
        return states

    def save_episode_tracks(self, slug, payload, fetched_at=None):
        db = self._ensure_init()
        ts = _now_ms() if fetched_at is None else int(fetched_at)
        incoming_tracks = payload.get("tracks") if isinstance(payload.get("tracks"), list) else []
        existing = self.get_episode_tracks(slug)

        # Never wipe a non-empty archived tracklist with an empty upstream response.
        keep_existing_tracks = bool(existing and len(existing["tracks"]) > 0 and len(incoming_tracks) == 0)
        statements = [(
            """
            INSERT INTO episode_tracklists (
              slug, source, spinitron_id, spinitron_url, description, fetched_at
            ) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET
              source = CASE WHEN ? THEN episode_tracklists.source ELSE excluded.source END,
              spinitron_id = COALESCE(excluded.spinitron_id, episode_tracklists.spinitron_id),
              spinitron_url = COALESCE(excluded.spinitron_url, episode_tracklists.spinitron_url),
              description = CASE WHEN excluded.description != '' THEN excluded.description ELSE episode_tracklists.description END,
              fetched_at = excluded.fetched_at
            """,
            [
                slug,
                payload.get("source") or "spinitron",
                payload.get("spinitronId") or None,
                payload.get("spinitronUrl") or None,
                payload.get("description") or "",
                ts,
                1 if keep_existing_tracks else 0,
            ],
        )]

        if not keep_existing_tracks:
            statements.append(("DELETE FROM tracks WHERE episode_slug = ?", [slug]))
            for idx, track in enumerate(incoming_tracks):
                statements.append((
                    """
                    INSERT INTO tracks (
                      episode_slug, position, artist, song, album, isrc, time, offset_seconds, artwork
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    [
                        slug,
                        idx,
                        track.get("artist") or "",
                        track.get("song") or "",
                        track.get("album") or "",
                        track.get("isrc") or "",
                        track.get("time") or "",
                        max(0, int(track.get("offsetSeconds") or 0)),
                        track.get("artwork") or None,
                    ],
                ))

        db.batch(statements, "write")


def create_store(url=None, auth_token=None, db_path=None, read_only=False, backend=None):
    return Store(url=url, auth_token=auth_token, db_path=db_path, read_only=read_only, backend=backend)
