"""Check live manifest against the exact APK built by CI."""
import json
import os
import sys
from pathlib import Path


def matches_release(manifest, version, build, sha, size):
    return (manifest.get("version") == version
            and manifest.get("build_number") == int(build)
            and manifest.get("sha256") == sha
            and manifest.get("bytes") == int(size))


if __name__ == "__main__":
    try:
        manifest = json.loads(Path(sys.argv[1]).read_text())
        valid = matches_release(manifest, os.environ["EXPECTED_VERSION"],
                                os.environ["EXPECTED_BUILD"], os.environ["EXPECTED_SHA"],
                                os.environ["EXPECTED_BYTES"])
    except (OSError, ValueError, KeyError, TypeError):
        valid = False
    sys.exit(0 if valid else 1)
