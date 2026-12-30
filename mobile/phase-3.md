# Commute app · phase 3

Done means code is in place. Device checks and unverified data are tracked separately. No release or deployment.

| Status | Feature | Evidence or remaining work |
|---|---|---|
| Done | Native Simple Mode, From–To and ordered route search, return swap, trip view, cached stop and route search | Catalogue and direction tests |
| Done | Home and Office one-tap journeys, automatic return | Defaults to the return journey after 3 pm IST on open or resume. Manual swap overrides |
| Partial | Hindi and English, readable labels | Commute and main navigation bilingual. Some legacy controls and data remain English |
| Done | Redesigned bus cards, Save, Alert and Track, likely route, GPS age, stopped and moving states | Arrival estimates require data |
| Partial | 5–10 minute boarding alert, direction, destination and passed-stop filters | Synthetic movement tests. Android delivery requires a phone |
| Partial | Live map, 3D fleet map, expandable map, smooth markers, route overlays, stop details | Native map on demand and existing packaged 3D viewer. Requires device verification |
| Done | Nearby buses, tracking, favourites, speed and movement history, ML route prediction, sharing | Existing flows retained. ML comes from the feed |
| Partial | Weather | Noida weather uses Open-Meteo. Live response not verified on device |
| Done | Deep teal, mint, warm white, light, dark and AMOLED modes, bottom navigation, one-handed controls | Theme and navigation code |
| Partial | Staggered entry, animated ETA, pulsing dot, shared transition, skeletons, haptics, reduced motion, fewer pop-ups | Reduced-motion card tested. Motion and physical feedback need device review |
| Partial | Tab state, scroll retention, 200–300 ms transitions, stable GPS updates | Persistent tabs, timed fades. Device profiling pending |
| Partial | Versioned config, HTTPS validation, cache and safe defaults | Offline before bootstrap. Native screens and the packaged renderer use remote addresses. Live endpoints await approval |
| Partial | One-stop destination alarm and lock-screen journey notification | Foreground service implemented. Device validation pending |
| Done | Leave Now | Uses commuter's walking minutes and measured ETA |
| Blocked | Double-decker, normal and unknown badges | Verified fleet register unavailable. Classification disabled, Unknown shown |
| Partial | Offline mode, battery saver | Local catalogue and saved trips, longer poll intervals. Battery consumption unmeasured |
| Partial | Voice search | Android speech intent requires a recognizer and device test |
| Partial | Live family sharing | Shares public bus tracking and trip stops. Needs recipient test |
| Partial | Home screen widget | Launcher test pending |
| Partial | Metro connections | Only named metro stops in the catalogue |
| Blocked | Fare estimate and last-bus warning | Verified fares and timetables unavailable. Both switched off |
| Partial | Crowd seat reports | Expires after 10 minutes. Optional shared Redis with per-process fallback. Multi-instance verification pending |
| Partial | Diversion detection | GPS heuristic, no operator confirmation |
| Blocked | Open, background, swiped-away, force-stopped alert tests, low-end phone, hardware FPS, cached start and button timings | No Android device connected |
| Partial | Slow and offline network checks | Automated checks only. Device network shaping pending |
| Done | Automatic read failover and cached config mirrors | Simulated timeouts, malformed data, offline, stale data, recovery and maintenance tested |
| Done | Website Sleep Mode isolation | API split, app tracking and normal GPS cadence tested. Genuine maintenance remains enforced |
| Partial | Mandatory updates on Direct Download, PhonePe and Government App Store | Each compile-time variant tested. Real listings and phone checks pending |
| Blocked | Three signed 2.1.18 (38) APKs, installation over v2.1.17 and data retention | Only GitHub Actions holds the signing key. Verified original certificate and package. Candidate artifacts require private verification |

## Local verification

Flutter analysis passed. All 46 Flutter tests passed. Seven distribution checks also passed with each store define. All three Flutter bundles compiled. Android 36 resources and Kotlin compiled independently. Eight configuration, signing and release checks passed. Backend tests had 265 passes, six skips and one pre-existing analytics failure. The public page test expects an HTML file for the virtual embed path created by embed.js.

See RELEASE.md for signing, remote configuration, data requirements and Android checks.
