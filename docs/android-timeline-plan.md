# Build 46 arrival estimates without an APK update

The Android Nearby response formatter targets version 2.1.26. It runs before compression and changes the response copy only. This release needs the backend and web changes deployed together. It does not change the APK, minimum version, signing key or the GPS freshness rules.

## Presentation

- On a fresh stationary fix, supply estimated minutes in the compact card's existing ETA field. The stop estimate includes a two-minute wait. As polling continues, extend that wait by two minutes whenever it runs out. Each server process tracks the wait separately. A restart or change of worker can reset it.
- Include the IST arrival clock and remaining minutes beside the next stop and up to two following stops in the detail timeline. Show the timeline in the location caption during enrichment or GPS delay because the app hides the usual ETA field then.
- The compact card reads the destination first and the direction second. For Build 46 Nearby requests the formatter appends a text timeline to the visible caption, keeping the first line intact. Tapping still expands only the speed chart. The timeline may also appear in the details or selected bus panel.
- The planner uses the fleet endpoint and falls back to Nearby at night. Its fallback always sends two coordinates formatted with exactly five decimal places. Leave the destination untouched on those requests and outside the Nearby radius choices. An ambiguous Nearby request with that exact coordinate format and an explicit destination can still hide the compact timeline. The response shape depends on Build 46 client behaviour, so test again before supporting another version.
- The bundled Fleet Map cannot load the new JavaScript. A bus Share link opened in a browser uses the web timeline after deployment.

## Estimation and verification

Prefer recent movement data or an existing trusted estimate. If no reliable speed is available, the display calculation assumes 18 km/h. Without mapped road distance, a known platform's direct distance is an approximation. Keep the last fix timestamp and GPS status visible. Do not create a future stop when the feed and route history cannot identify one.

Verify a Build 46 phone with a moving bus, a two-minute stop, a longer wait, delayed GPS and resumed movement. Check the compact and detail views separately, including buses with an explicit destination. Confirm the journey planner still stops at the destination. Roll back the response formatter and web assets together if needed.
