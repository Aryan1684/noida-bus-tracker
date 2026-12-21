#!/usr/bin/env bash
set -euo pipefail
apk=mobile/build/app/outputs/flutter-apk/app-release.apk
bin=$(dirname "$(find "$ANDROID_HOME/build-tools" -name apksigner -type f | sort -V | tail -1)")
"$bin/apksigner" verify --print-certs "$apk" | tee "$RUNNER_TEMP/govin-cert.txt"
digest=$(sed -n 's/.*certificate SHA-256 digest: //p' "$RUNNER_TEMP/govin-cert.txt" | sort -u)
echo "Parsed signer $digest"
test "$digest" = "0f4947f9b3607f546ef00ba8edd958b7dffa8061d00ec5c1e06cef67784e9c0c"
test "$digest" = "$(jq -r .signer_sha256 frontend/downloads/android.json)"
echo "Verified signing certificate $digest"
"$bin/aapt" dump badging "$apk" > "$RUNNER_TEMP/govin-manifest.txt"
head -n 3 "$RUNNER_TEMP/govin-manifest.txt"
for value in "name='com.noidabus.noida_bus_tracker'" "versionCode='37'" "versionName='2.1.17'"; do
  grep '^package:' "$RUNNER_TEMP/govin-manifest.txt" | grep -F "$value"
done
grep -E '^(sdkVersion|targetSdkVersion|uses-permission)' "$RUNNER_TEMP/govin-manifest.txt"
if grep -Eq 'application-debuggable|android.permission.(REQUEST_INSTALL_PACKAGES|ACCESS_BACKGROUND_LOCATION|READ_CONTACTS|RECORD_AUDIO|CAMERA|READ_SMS)' "$RUNNER_TEMP/govin-manifest.txt"; then
  echo 'Unexpected permissions or debug flag'
  exit 1
fi
for permission in INTERNET ACCESS_COARSE_LOCATION ACCESS_FINE_LOCATION; do
  grep -F "android.permission.$permission'" "$RUNNER_TEMP/govin-manifest.txt"
done
test "$(stat -c %s "$apk")" -lt 150000000
for file in noida-network.json app-experience.json; do
  unzip -p "$apk" "assets/flutter_assets/assets/$file" | cmp - "mobile/assets/$file"
done
root=mobile/android/app/src/main/assets/fleet
while IFS= read -r -d '' file; do
  unzip -p "$apk" "assets/fleet/${file#"$root"/}" | cmp - "$file"
done < <(find "$root" -type f -print0)
out=govin-output
mkdir -p "$out"
cp "$apk" "$out/noida-bus-tracker-govin-2.1.17-37.apk"
cd "$out"
sha256sum *.apk | tee SHA256SUMS.txt
stat -c 'APK size %s bytes' *.apk
