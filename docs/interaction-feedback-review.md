# Meaningful interaction feedback — review checklist

This branch targets usability, not route geometry, prediction, provider routing,
production release or polling-frequency changes. No new APK version is requested.

## Design contract

- Acknowledge a deliberate user action immediately; show busy state when the work is asynchronous.
- Completion messages mean the corresponding operation succeeded, not that analytics succeeded.
- Preserve typed input on retry; distinguish unavailable data from an empty result.
- Report replay progress as recorded fixes and replay time; never simulate live movement.
- Pulse only on a genuinely newer GPS timestamp. Respect reduced-motion preferences.
- Haptics for successful manual actions are opt-in. Automatic polling stays quiet.
- Downloads acknowledge browser handoff only; the browser owns progress and installation.
- Receipt status is private-by-reference and only changed by authenticated admins.
  The receipt table uses the analytics database, not the ML database. It stores no
  submitted content, bus ID or visitor ID. If tracking storage is unavailable, an
  accepted Web3Forms submission still succeeds and tracking availability is explicit.
  Both backend instances must share the configured analytics database for consistent
  receipt lookup. Verify table creation and backend-only access in a staging DB.

## Automated and manual gates

| Scenario | Expected behavior |
| --- | --- |
| Search while offline / HTTP 429 / degraded response | Local results retained, failure notice and retry; no false empty result |
| Rapid typing / clear search | Out-of-order requests cannot overwrite new query |
| Report success / failure / repeated submit | Pending state; one active submission; success independent of analytics; selection retained on failure |
| GPS permission denial / timeout / repeated locate | Clear pending state; no duplicate request; recoverable error |
| Refresh while backoff active | Explain wait; do not bypass traffic controls |
| Fresh vs duplicate or stale GPS | Pulse only on a newer non-stale fix; stale data never shown as live |
| Playback controls | Progress based on recorded fixes; pause, replay, completion and cleanup |
| Favourites | Persist, undo, show saved but unavailable buses; storage failure is recoverable |
| Follow | Persistent status, explicit stop; no hidden tracking when playback starts |
| Share | Tracking link; copy failure recovery; browser cancellation is not failure |
| APK click | Immediate handoff acknowledgement; no fabricated download percent |
| Mandatory Android update | Pending button disabled; instructions after browser handoff; cannot dismiss |
| Feedback tracking | Provider failure creates no receipt; DB failure does not falsely reject accepted feedback |
| Admin review | Invalid token rejected; only valid stages; no auto-advance |
| Admin refresh | Separate sync states and last successful timestamp; preview optional announcement before publication |
| Accessibility | Keyboard operation, live-region text and reduced motion; no sound by default |
| Maps / routes | Compare existing route data and packaged fleet assets; verify mobile and desktop at multiple sizes |

Existing GitHub Actions run backend tests, JavaScript syntax and regression suites,
Android analysis, widget tests, build and packaged asset verification. New receipt
and APK handoff tests are included. Verify vibration intensity, physical Android
installation, animation performance, native Fleet Map and staging database access
manually. A CI build artifact is not a published APK.

## Remaining polish and risks

The browser cannot observe a native APK download completing. Receipts are persisted
only when a configured shared PostgreSQL analytics database is available. A provider
timeout can leave delivery uncertain; do not automatically retry submissions.
No new custom notification sound, pixel-perfect palette preview, or measured
animation/battery benchmarks are included in this branch. Existing startup and
nearby alert implementations remain in place.
