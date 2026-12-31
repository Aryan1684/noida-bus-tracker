# Android service pages from 2.1.20

The candidate workflow reads CONFIG_URL from CANDIDATE_MOBILE_CONFIG_URL when set. Otherwise it reads Backend/mobile-config.json on the candidate branch. Keep the configured URL available for the lifetime of these installs. Never put secrets in this file.

Edit pages.maintenance, pages.optional or pages.required in the active document. Increase the top-level revision by one, keep all existing connection settings and publish the complete JSON. A config-only commit on this candidate branch skips signing. Relaunch while online or wait for the next config refresh. Through 2.1.24, an optional notice already seen stays dismissed for that version.

| Setting | Values |
| --- | --- |
| title, titleHi | English and Hindi, up to 72 characters |
| message, messageHi | Up to 300 characters. Blank uses the original notice |
| action, actionHi | Up to 24 characters. The mandatory store button keeps the store name |
| accent | Six-digit hex colour with a leading # |
| icon | bus, repair, clock, update or shield |
| shape | square, round or standard |
| layout | compact or standard |

The maintenance status and return time stay visible. The required version, store channel, approved download destination and mandatory block remain independent of presentation. Never raise the minimum version before a compatible update is available on that channel.

The fareEstimate section supplies distance bands and special direct journeys in either direction. Exact verified prices take precedence. guideBefore controls which older versions need the migration page. The last accepted settings stay cached offline.

During scheduled Fleet Map sleep only, trip searches and trip alerts use the Android Nearby endpoint around the public boarding stop. nightPlannerRadiusKm controls that radius within 1 to 25 km. This does not reopen the sleeping website or use the rider's current position. Normal maintenance and mandatory updates remain in effect.

## Optional update reminders from 2.1.25

Edit updateReminders in Backend/mobile-config.json and increment revision.
Keep frequency at `launch` to show the existing optional popup once each time the app process starts. Returning from another app or refreshing settings cannot stack another popup. Launch mode stores no dismissal on disk.

- `once` remembers the dismissal for this release and channel.
- `daily` waits 24 hours after dismissal.
- `reminder` waits the configured minutes (1 through 525600).
- `off` disables all optional prompts.

Timed reminders appear on the next eligible launch or check after the delay. Increase campaign to reset saved dismissal times. An empty versions list includes all eligible installed versions. Use exact installed version strings to narrow it. Channels can include website, phonepe and govin.

The website version endpoint and verified store policies decide whether a newer release is available. The existing minimum version setting controls mandatory updates independently. Do not raise a minimum until that channel can install its update.
