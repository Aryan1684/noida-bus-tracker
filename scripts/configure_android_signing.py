"""Materialize only the permanent signing key on an ephemeral Actions runner."""
import base64
import hashlib
import os
from pathlib import Path
import subprocess
from verify_android_candidate import CERT, previous

keys = ("SIGNING_KEYSTORE_B64", "SIGNING_STORE_PASSWORD", "SIGNING_KEY_ALIAS", "SIGNING_KEY_PASSWORD")
if not all(os.environ.get(key) for key in keys):
    raise SystemExit("Permanent signing secrets missing. No APK build allowed.")
previous()
os.umask(0o077)
android = Path("mobile/android")
store = android / "app/ci-release.jks"
props = android / "key.properties"


def escape(value):
    if "\n" in value or "\r" in value:
        raise ValueError("Invalid signing property")
    return value.replace("\\", "\\\\").replace(" ", "\\ ").replace("=", "\\=").replace(":", "\\:")


with store.open("xb") as dest:
    dest.write(base64.b64decode("".join(os.environ[keys[0]].split()), validate=True))
try:
    certificate = subprocess.check_output([
        "keytool", "-exportcert", "-keystore", store,
        "-alias", os.environ[keys[2]], "-storepass:env", keys[1],
    ])
    if hashlib.sha256(certificate).hexdigest() != CERT:
        raise ValueError("Permanent signer does not match 2.1.17. Signing blocked.")
    names = ("storeFile", "storePassword", "keyAlias", "keyPassword")
    values = [str(store.resolve()), *(os.environ[k] for k in keys[1:])]
    with props.open("x", encoding="utf-8") as dest:
        dest.write("".join(f"{name}={escape(value)}\n" for name, value in zip(names, values)))
except BaseException:
    store.unlink(missing_ok=True)
    raise
print("Verified permanent release certificate before build.")
