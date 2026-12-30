# Commute app · phase 2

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
| Partial | Versioned config, HTTPS validation, cache and safe defaults | Offline before bootstrap. Existing packaged web renderer still has independent web settings |
| Partial | One-stop destination alarm and lock-screen journey notification | Foreground service implemented. Device validation pending |
| Done | Leave Now | Uses commuter's walking minutes and measured ETA |
| Blocked | Double-decker, normal and unknown badges | Verified fleet register unavailable. Classification disabled, Unknown shown |
| Partial | Offline mode, battery saver | Local catalogue and saved trips, longer poll intervals. Battery consumption unmeasured |
| Partial | Voice search | Android speech intent requires a recognizer and device test |
| Blocked | Live family sharing | Scheduled for phase 3 |
| Blocked | Home screen widget | Scheduled for phase 3 |
| Blocked | Metro connections | Scheduled for phase 3 |
| Blocked | Fare estimate and last-bus warning | Scheduled for phase 3 |
| Blocked | Crowd seat reports | Scheduled for phase 3 |
| Blocked | Diversion detection | Scheduled for phase 3 |
| Blocked | Open, background, swiped-away, force-stopped alert tests, low-end phone, hardware FPS, cached start and button timings | No Android device connected |
| Partial | Slow and offline network checks | Automated checks only. Device network shaping pending |

Flutter analysis passed. The full run passed 31 tests with one off-screen widget assertion. All seven focused tests passed after scrolling to that control. Kotlin activity compilation passed against Android and Flutter jars. On-device checks are still required. One active watch, limited to two hours.
