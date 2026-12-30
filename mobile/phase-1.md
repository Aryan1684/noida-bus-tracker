# Commute app · phase 1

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
| Blocked | One-stop destination alarm and lock-screen journey notification | Scheduled for phase 2 |
| Blocked | Leave Now | Scheduled for phase 2 |
| Blocked | Double-decker, normal and unknown badges | Scheduled for phase 2 |
| Blocked | Offline mode, battery saver | Scheduled for phase 2 |
| Blocked | Voice search | Scheduled for phase 2 |
| Blocked | Live family sharing | Scheduled for phase 3 |
| Blocked | Home screen widget | Scheduled for phase 3 |
| Blocked | Metro connections | Scheduled for phase 3 |
| Blocked | Fare estimate and last-bus warning | Scheduled for phase 3 |
| Blocked | Crowd seat reports | Scheduled for phase 3 |
| Blocked | Diversion detection | Scheduled for phase 3 |
| Blocked | Open, background, swiped-away, force-stopped alert tests, low-end phone, hardware FPS, cached start and button timings | No Android device connected |
| Partial | Slow and offline network checks | Automated checks only. Device network shaping pending |

Analyzer found no errors or warnings and one import advisory. The first run passed 29 tests. The offline test exposed too many route sections before arrivals, so arrivals now appear first. See the later phase for the full rerun.
