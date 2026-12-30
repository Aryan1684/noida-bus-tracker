# Android 2.1.18 (38) candidate

Testing branch only. No release request, website APK, published version, store listing or production switch was changed.

## Identity and update safety

All three distributions use `com.noidabus.noida_bus_tracker` and Android API 24 or later. The website manifest and signed APK are 2.1.17 (36). The Gov.in and Indus submission branches record build 37, so 38 is the proposed next code. Recheck store consoles before distribution. An unpublished higher build would require a higher code.

Expected SHA-256 of the one Android release certificate

```text
0f4947f9b3607f546ef00ba8edd958b7dffa8061d00ec5c1e06cef67784e9c0c
```

The verifier checks the existing APK bytes, manifest, certificate, package, version and alignment. The signing script checks the selected keystore certificate before Gradle. The candidate verifier rejects extra signers, debug builds, a changed package or a non-increasing code. Neither debug signing nor key generation is a fallback.

The same preferences retain favourites, theme, sound, vibration, analytics and consent settings. Older proximity alerts cannot safely infer the rider's destination. Riders choose a boarding stop and destination before enabling smart alerts. Test the real upgrade on an installation signed by this certificate. A differently signed legacy APK or a store re-signing the app can prevent replacement. Versions using the pre-2.1.16 debug certificate are outside this continuity guarantee.

## Private builds

The signing key is available only to GitHub Actions. The separate `.github/workflows/android-candidate.yml` uses read-only repository access with no deployment, release, store submission or Git write steps. It requires the existing four Android signing secrets. Use a public age recipient for encryption. Keep its decryption identity off the runner. Signed APKs are encrypted before upload with a one-day artifact retention period. Only the outputs in `encrypted/*.apk.age` are uploaded. This protects the APKs. This repository is public. The dedicated build runs only on pushes to the authorized Android candidate branch. The public age recipient is for transport encryption only. The private identity stays outside GitHub.

The existing `mobile-build.yml` contains the production publishing path. Do not use that path for private signing. Keep the release request unchanged unless separately approved.

Each APK has its own compile-time distribution value. The three share an application ID, so a phone has one installation.

| Build | Distribution | Mandatory update source |
|---|---|---|
| Direct Download | website | Configured version endpoint and cached minimum for this installed version |
| PhonePe | phonepe | Only the validated PhonePe/Indus record in `stores.phonepe` |
| Government App Store | govin | Only the validated Gov.in record in `stores.govin` |

Until verified, leave store records null. Set `listing_url`, `published_version`, `minimum_version` and optional `announce` after confirming the reviewed listing is live. Use HTTPS on an approved store host. Never point a store build at an APK. The minimum must not exceed the published version. For direct users, confirm the new install file is served before raising the minimum. Version comparisons use the semantic version name.

## Change infrastructure without rebuilding

`Backend/mobile-config.json` is the schema 1 public document. This branch includes only an offline test fixture. The proposed backend serves it at `/api/mobile/config`. The single build-time `CONFIG_URL` comes from `MOBILE_CONFIG_URL` or the stable repository path in CI. Prefer a long-lived HTTPS address on a domain the operator controls. Keep its DNS and TLS working across migrations. Serve the JSON directly, without a redirect. A fresh install cannot discover a new root if the original address disappears. A cached client can recover through its previously trusted mirrors. Keep the original root available even after migrating mirrors.

Before testing live operation, the approved backend must serve `/api/mobile/buses` through both public gateways, `/api/mobile/seats`, and the new config. Check the config address from a fresh install. The working tree has not been deployed. Before a first successful bootstrap, offline search uses the bundled route catalogue and live services stay off.

Update URL paths, timeouts between polls, thresholds for maintenance, data and feature flags in one public document. Preserve API response contracts and increment `revision` every time. Roll back by publishing the former values under a higher revision. The client rejects redirects for bootstrap requests, non-HTTPS addresses, older revisions and invalid documents. Never include private keys, access tokens or credentials in the file. Configured mirrors and alternate APIs must be trusted. Nearby queries include coordinates.

Local dry runs from the repository root

```sh
python3 scripts/mobile_config.py --move https://noida-bus-tracker.onrender.com https://gateway.example.org --dry-run
python3 scripts/mobile_config.py --url buses https://gateway.example.org/v2/fleet --url fleetBuses https://gateway.example.org/v2/fleet --failover buses https://standby.example.org/v2/fleet --dry-run
python3 scripts/mobile_config.py --maintenance on --message "GPS maintenance" --until 2099-01-01T01:00:00+05:30 --dry-run
python3 scripts/mobile_config.py --maintenance off --dry-run
```

Use the actual maintenance end time. Omitting `--dry-run` updates the local document only. For a server change, stage the new endpoints before switching the manifest. Update mirrors consistently and keep the old service running through the cache transition. The app tries one configured alternate for eligible GET failures. Real maintenance, mandatory updates, throttling, auth errors, redirects and writes are never retried through a different provider. The 3D map can use a separate public GPS-only backup. Its predictions are unavailable during backup operation.

Website sleep still applies to the web fleet. App tracking uses the separate mobile endpoint, nearby API and real maintenance status. GPS capture stays at the daytime cadence overnight. This increases overnight GPS calls compared with five-minute capture. Overnight database batching and the automatic training pause remain in place.

## Data and device checks still required

Keep `features.types`, `features.fares` and `features.lastBus` false until source records are verified. Each entry requires a public HTTPS source, a verified flag and a future UTC expiry. Conflicting or expired records suppress the result. Unknown vehicles stay unknown.

Before distribution, test all three signed candidates on separate installs over 2.1.17. Record favourites and settings before and after a normal update. Test a blocked and an allowed version per channel, back navigation, offline restart, store and installer launch, recovery after a minimum is removed, website sleep and real maintenance. Test GPS loss, direction reversal, passed stops, notification denial, lock screen, foreground, background and swipe-away behaviour on a low-end phone. Android force-stop prevents background work until the user reopens the app. One active trip watch is limited to two hours. Measure cached start, tap latency and frame timing on hardware.
