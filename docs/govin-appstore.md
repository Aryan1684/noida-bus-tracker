# Noida Bus Tracker for Gov.in AppStore

## Store listing draft

**Name** — Noida Bus Tracker

**Suggested category** — Travel & Local or Public Transport, depending on the console options.

**Short description**

Find nearby electric buses and explore routes in Noida and Greater Noida.

**Full description**

Choose a place in Noida or Greater Noida and see the electric buses reporting nearby. Search for a landmark, move the map pin or use your current location. Adjust the search radius from 1 to 15 km to see more or fewer buses.

Check when a bus last reported its position before you head out. Open a bus to see its speed, recent movement and likely direction. Save favourites, share a bus or switch on a nearby alert while the tracker is open. The Fleet Map lets you explore routes and stops across the network.

When enough information is available, the tracker shows an estimated arrival and a three-minute position forecast. Delayed GPS reports are labelled. Forecasts, routes and directions are estimates and can change at junctions or during diversions.

Noida Bus Tracker is an independent project. It is not affiliated with the government or the bus operator. Bus positions come from MARGDARSHI / UPSRTC. Live features depend on internet access and the availability of the source feed.

No account is needed. The app explains its required usage analytics before first use. You can search without granting location access. Sharing a broad GPS area for coverage analysis is optional.

**Release notes**

The first Gov.in edition includes the live bus tracker, nearby alerts, route explorer, Fleet Map, saved favourites, trip estimates, themes and feedback from v2.1.17. You can read the privacy notice before continuing. Update prompts use Gov.in AppStore.

## Submission details

| Field | Value |
| --- | --- |
| Release | 2.1.17, Android version code 37 |
| Application ID | `com.noidabus.noida_bus_tracker` |
| APK | `noida-bus-tracker-govin-2.1.17-37.apk` |
| Minimum and target Android API | 24 and 36 |
| APK size | 56,368,781 bytes |
| APK SHA-256 | `d73a1a1734bf6680d52cc57c44b42751c8e9fd36bb158d4c27768e2e52d9a142` |
| Signing certificate SHA-256 | `0f4947f9b3607f546ef00ba8edd958b7dffa8061d00ec5c1e06cef67784e9c0c` |
| Privacy | https://noidabus.netlify.app/privacy.html |
| Support | https://noidabus.netlify.app/contact.html |
| Data sources | https://noidabus.netlify.app/data-sources.html |
| Developer guidance | [Gov.in AppStore hosting and security guidelines](https://apps.gov.in/assets/SOP/App-Hosting-%26-Security-Guidelines.pdf) |

### Permissions and data

- **Internet** provides live GPS data, nearby searches, mapping, forecasts, remote settings, version checks, analytics and feedback.
- **Approximate and precise foreground location** centre the map or find buses around the rider when they choose to use location. The rider can instead search or place a pin. No background location permission is needed.
- **App-specific receiver permission** protects internal Android event receivers. It requires no rider action.
- **Usage analytics** requires acknowledgement. Disclose the installation and session identifiers, device and app details, foreground activity, feature events and store channel. The optional coverage setting sends a separate broad area. Installation counts reflect app activity and cannot verify store downloads.
- **Other services** include map tiles and location lookup, the project API and feedback email providers. Feedback requires an email address for replies. The optional project support page links to Sygil. Tracking is free. Check the current support card and third-party terms before submitting.

### Verification completed on 21 December 2026

The [release build](https://github.com/Aryan1684/noida-bus-tracker/actions/runs/50855090906) passed Flutter analysis and 29 tests. The APK has the same signing certificate as the direct v2.1.17 release. The build checked all packaged Fleet Map files against their build inputs. The downloaded archive and APK matched their SHA-256 checksums. ARM64, ARMv7 and x86-64 binaries are included.

The [offline Android 14 emulator test](https://github.com/Aryan1684/noida-bus-tracker/actions/runs/50857254978) installed the original signed build 36, saved the usage and GPS notice choices, upgraded in place to build 37 and opened the bundled route list containing Botanical Garden. After clearing app data it checked the independent-project disclosure and privacy link, then reached Nearby buses without granting location access. This test did not exercise live GPS, map rendering on physical devices, external store links or payment services.

### Release checks

1. Use the signed APK from the [candidate run](https://github.com/Aryan1684/noida-bus-tracker/actions/runs/50855090906). Extract the ZIP before uploading. Compare the APK checksum with the included `SHA256SUMS.txt`.
2. The direct download, PhonePe and Gov.in variants share an application ID. Build 37 replaces direct build 36 on the same device. For separate testing, use another device or emulator. Coordinate the next Android version code across all variants and use a code above 37 for the next release.
3. On a physical device, check location allowed and denied, search for Botanical Garden, compare GPS timestamps and map arrows, select a route, switch themes and reopen the app. Check WebView rendering and GPS freshness during service hours. Use actual in-app screenshots for the listing.
4. Confirm developer verification, authority to redistribute the source data, current privacy disclosures and all store review requirements. Submit under the independent developer identity. Do not imply government endorsement.

## Update controls for maintainers

The build uses `APP_DISTRIBUTION=govin`. Native usage events set `distribution_channel` to `govin`. Gov.in ignores the direct APK version policy, its cached minimum, and other stores' update links. The existing direct and PhonePe binaries are unchanged.

After store approval, add the real listing URL and approved version to the `govin` object in the deployed `frontend/app-update-channels.json`. Keep the entire JSON below 4096 bytes. Until then, missing configuration does not block startup.

- `listing_url` must be the app-specific HTTPS listing on apps.gov.in or apps.mgov.gov.in. Verify the final store URL before enabling prompts.
- `published_version` is the version a rider can actually install. `minimum_version` defaults to `0.0.0` and must never exceed the published version.
- `announce` enables a one-time optional prompt for older supported versions. An optional `notice` contains a matching version, message and list of features.
- A missing, invalid or unavailable policy lets the app start. These controls are managed in the JSON file, independently of the existing direct-download admin panel.
