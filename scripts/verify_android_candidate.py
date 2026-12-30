"""Verify Android install identity against the pinned 2.1.17 release before distribution."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

CERT = "0f4947f9b3607f546ef00ba8edd958b7dffa8061d00ec5c1e06cef67784e9c0c"
PACKAGE = "com.noidabus.noida_bus_tracker"
DOWNLOADS = Path("frontend/downloads")


def sdk(tool, *args):
    folder = Path(os.environ["ANDROID_HOME"]) / "build-tools"
    # Keep apksigner output and package parsing reproducible across runner updates.
    tools = folder / "35.0.0"
    return subprocess.check_output([tools / tool, *args], text=True)


def check_identity(certificates, details, version, code):
    signers = re.findall(r"^Signer #\d+ certificate SHA-256 digest: (\w+)$", certificates, re.M)
    if signers != [CERT] or "CN=Android Debug" in certificates:
        raise ValueError("Expected the single original 2.1.17 release certificate")
    expected = f"package: name='{PACKAGE}' versionCode='{code}' versionName='{version}'"
    if not details.startswith(expected) or "application-debuggable" in details:
        raise ValueError("Unexpected package, version or debuggable APK")


def verify(apk, version, code):
    certificates = sdk("apksigner", "verify", "--print-certs", apk)
    for line in certificates.splitlines():
        if "certificate SHA-256 digest:" in line:
            print(line)
    check_identity(certificates, sdk("aapt2", "dump", "badging", apk), version, code)
    sdk("zipalign", "-c", "4", apk)
    print(f"Verified {apk.name} · {PACKAGE} · {version} ({code}) · {CERT}")


def previous():
    release = json.loads((DOWNLOADS / "android.json").read_text())
    apk = DOWNLOADS / Path(release["apk_path"]).name
    if (release["signer_sha256"] != CERT or apk.stat().st_size != release["bytes"]
            or hashlib.sha256(apk.read_bytes()).hexdigest() != release["sha256"]):
        raise ValueError("Previous APK or release manifest does not match")
    verify(apk, release["version"], release["build_number"])
    # Both signed App Store submissions used build 37, ahead of the web APK.
    return max(37, release["build_number"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--candidate", type=Path)
    parser.add_argument("--version")
    parser.add_argument("--code", type=int)
    args = parser.parse_args()
    last = previous()
    if args.candidate:
        if not args.version or not args.code or args.code <= last:
            parser.error(f"Version and a build number above {last} required")
        verify(args.candidate, args.version, args.code)
