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
from pipeline.static_site import build_static_site


def parse_args(argv=None):
    args = list(argv) if argv is not None else []
    opts = {
        "out_dir": str(Path.cwd() / "dist"),
        "require_remote": False,
    }
    i = 0
    while i < len(args):
        arg = args[i]
        if arg == "--require-remote":
            opts["require_remote"] = True
        elif arg.startswith("--out="):
            opts["out_dir"] = str((Path.cwd() / arg[len("--out="):]).resolve())
        elif arg == "--out" and i + 1 < len(args):
            i += 1
            opts["out_dir"] = str((Path.cwd() / args[i]).resolve())
        i += 1
    return opts


def main(argv=None):
    load_dotenv(ROOT / ".env")
    opts = parse_args(sys.argv[1:] if argv is None else argv)

    if opts["require_remote"] and not os.environ.get("TURSO_DATABASE_URL"):
        print("TURSO_DATABASE_URL is required when running with --require-remote", file=sys.stderr)
        return 1

    with create_store(read_only=True) as store:
        summary = build_static_site(store, out_dir=opts["out_dir"])

    print(json.dumps(summary, indent=2))
    if summary["episodeCount"] == 0:
        print("Refusing to publish empty site: 0 episodes found in database.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
