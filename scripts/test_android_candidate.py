"""Fail-closed tests for candidate signing and delivery. No key material required."""
import os
from pathlib import Path
import subprocess
import sys
import unittest
from scripts.verify_android_candidate import CERT, PACKAGE, check_identity

ROOT = Path(__file__).resolve().parents[1]


class AndroidCandidateTest(unittest.TestCase):
    def test_original_identity_only(self):
        signer = f"Signer #1 certificate SHA-256 digest: {CERT}"
        details = f"package: name='{PACKAGE}' versionCode='38' versionName='2.1.18'"
        check_identity(signer, details, "2.1.18", 38)
        for cert, info in [
            (signer.replace(CERT, "a" * 64), details),
            (signer + "\n" + signer, details),
            (signer + "\nCN=Android Debug", details),
            (signer, details.replace(PACKAGE, "other.app")),
            (signer, details.replace("38", "37")),
            (signer, details.replace("2.1.18", "2.1.17")),
            (signer, details + "\napplication-debuggable")
        ]:
            with self.assertRaises(ValueError):
                check_identity(cert, info, "2.1.18", 38)

    def test_secretless_build_fails_before_creating_files(self):
        result = subprocess.run([sys.executable, str(ROOT / "scripts/configure_android_signing.py")],
                                env={"PATH": os.environ["PATH"]}, capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Permanent signing secrets missing", result.stderr)
        gradle = (ROOT / "mobile/android/app/build.gradle.kts").read_text()
        self.assertNotIn('signingConfigs.getByName("debug")', gradle)
        self.assertIn('signingConfigs.getByName("production")', gradle)

    def test_no_publishing_or_plain_apk_upload(self):
        workflow = (ROOT / ".github/workflows/android-candidate.yml").read_text()
        for fragment in ["contents: write", "gh release", "git push", "NETLIFY_BUILD_HOOK"]:
            self.assertNotIn(fragment, workflow)
        self.assertIn("contents: read", workflow)
        self.assertIn("for channel in website phonepe govin", workflow)
        self.assertIn("/encrypted/*.apk.age", workflow)
