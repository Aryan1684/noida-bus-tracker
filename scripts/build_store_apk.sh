#!/usr/bin/env bash
set -euo pipefail
case "$1" in website|phonepe|govin) channel="$1";; *) exit 2;; esac
: "${CONFIG_URL:?}" "${RELEASE_VERSION:?}" "${RELEASE_BUILD:?}" "${RUNNER_TEMP:?}"
(cd mobile && flutter build apk --release --no-pub \
  --dart-define="CONFIG_URL=$CONFIG_URL" --dart-define="APP_DISTRIBUTION=$channel" \
  --build-name="$RELEASE_VERSION" --build-number="$RELEASE_BUILD")
apk="$RUNNER_TEMP/noida-$channel.apk"
cp mobile/build/app/outputs/flutter-apk/app-release.apk "$apk"
python3 scripts/verify_android_candidate.py --candidate "$apk" --version "$RELEASE_VERSION" --code "$RELEASE_BUILD"
unzip -p "$apk" assets/flutter_assets/assets/noida-network.json | cmp - frontend/assets/noida-network.json
unzip -p "$apk" assets/fleet/api-config.js | cmp - mobile/android/app/src/main/assets/fleet/api-config.js
