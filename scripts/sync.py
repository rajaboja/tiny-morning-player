#!/usr/bin/env python3
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline.db import create_store
from pipeline.env import load_dotenv
from pipeline.sync import parse_sync_args, sync_database


def main(argv=None):
    load_dotenv(ROOT / ".env")
    opts = parse_sync_args(sys.argv[1:] if argv is None else argv)

    if opts["require_remote"] and not os.environ.get("TURSO_DATABASE_URL"):
        print("TURSO_DATABASE_URL is required when running with --require-remote", file=sys.stderr)
        return 1

    with create_store() as store:
        summary = sync_database(
            store,
            full=opts["full"],
            max_pages=opts["max_pages"],
            recent_days=opts["recent_days"],
        )
    print(json.dumps(summary, indent=2))
    if summary["tracksAttempted"] > 0 and summary["tracksFetched"] == 0 and len(summary["errors"]) > 0:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
