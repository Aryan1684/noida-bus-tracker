# Build 46 arrival estimates without an APK update

The Android Nearby response formatter targets version 2.1.26. It runs before compression and changes the response copy only. This release needs the backend and web changes deployed together. It does not change the APK, minimum version, signing key or the GPS freshness rules.

## Presentation

- On a fresh stationary fix, supply estimated minutes in the compact card's existing ETA field. The stop estimate includes a two-minute wait. As polling continues, extend that wait by two minutes whenever it runs out. Each server process tracks the wait separately. A restart or change of worker can reset it.
- Include the IST arrival clock and remaining minutes beside the next stop and up to two following stops in the detail timeline. Show the timeline in the location caption during enrichment or GPS delay because the app hides the usual ETA field then.
- The compact card always gives the destination priority and hides its ETA row on stale fixes. When no explicit destination is present, show the text timeline in the direction caption. Tapping the card still expands only the speed chart. The direction caption also appears on the selected bus panel. Preserve the journey planner's destination and original next-stop key. A guaranteed clock on every compact card requires a Flutter change.
- The bundled Fleet Map cannot load the new JavaScript. A bus Share link opened in a browser uses the web timeline after deployment.

## Estimation and verification

Prefer recent movement data or an existing trusted estimate. If no reliable speed is available, the display calculation assumes 18 km/h. Without mapped road distance, a known platform's direct distance is an approximation. Keep the last fix timestamp and GPS status visible. Do not create a future stop when the feed and route history cannot identify one.

Verify a Build 46 phone with a moving bus, a two-minute stop, a longer wait, delayed GPS and resumed movement. Check the compact and detail views separately, including buses with an explicit destination. Confirm the journey planner still stops at the destination. Roll back the response formatter and web assets together if needed.
