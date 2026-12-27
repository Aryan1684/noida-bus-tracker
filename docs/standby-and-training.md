# Website standby and isolated forecast training

These are independent opt-ins. Default website traffic and inline training stay unchanged.
Do not use production credentials for a preview.

## Read-only website standby

Use only with a split installation where the public API and processing service
have separate origins and independent failure domains. This recovers from an API
outage only. A stopped GPS collector, expired feed, shared account suspension,
or failed processing host still prevents live tracking. This is not a second collector.

1. Set STANDBY_READ_TOKEN to a new random 64-character hex secret on processing.
   Keep it different from TRACKER_WORKER_TOKEN. Confirm normal API reads.
2. From ops/fleet-standby on a Workers Free account, configure secrets with
   wrangler secret put STANDBY_READ_TOKEN, wrangler secret put PROCESSING_ORIGIN
   (HTTPS origin only, no trailing slash), and wrangler secret put WEB_ORIGINS
   (comma-separated exact preview or site origins). Deploy with wrangler deploy.
   Never copy the main worker token, database credentials or admin secrets here.
   Keep request logging off. Nearby queries contain coordinates. Configure provider
   request limits before enabling. Browser origin checks are not authentication.
3. Verify an allowed Origin returns healthy JSON from /api/buses and
   /api/buses/nearby with test coordinates, a foreign Origin and /api/admin/fleet
   return 403, and scheduled sleep returns 503. Confirm activity remains within
   the free plan. Set STANDBY_ORIGIN in frontend/api-config.js to the Worker HTTPS
   origin. Allow that origin in connect-src if using a CSP. Review the site privacy
   disclosure before sending location data through another provider.
4. Test the website's main Nearby panel and Fleet Map with primary network failure,
   502, maintenance, 429 and recovery. Browser needs AbortSignal.any and timeout.
   Login, admin, write, search and analytics calls remain primary only. No APK change.
   Clear STANDBY_ORIGIN and republish to roll back. Remove standby secret after draining.

## Dedicated trainer

Use an existing separate host with spare resources. Do not enable on a production
collector until a worker host and direct/session PostgreSQL connection are available.
Install Backend/requirements.txt with the repository Python version. Provide the same
database variables and ML cutover settings as processing. No GPS or admin token required.
Stop in-flight training, set EXTERNAL_FORECAST_TRAINER=1 on processing and restart.
Set the same flag on the trainer, then run python forecast_worker.py from Backend.
No HTTP listener or second collector starts. The trainer holds its own advisory lock.
It pauses on sleep or schedule read failure. Processing reloads the shared model via
the existing model cache. Manual HTTP training returns 409 in external mode and
in-process progress cannot show remote activity. Monitor trainer logs, model age,
evaluation and processing RSS. If the worker exits, restart it or roll back.
Stop the trainer before unsetting the processing flag and restarting processing.

## Local load test

Run python scripts/bench-fleet.py after installing backend requirements and httpx.
The in-process ASGI test exercises public request admission and coalescing with a
40 ms simulated worker and Redis disabled. It excludes sockets, actual GPS, DB,
compression, rendering and TLS. The burst p95 includes scheduling delay and only
successful requests. Spread p95 starts at each request. Do not infer live capacity.
The default gate permits 50 simultaneous fleet reads per process, including waiters.
In split API mode, up to six fleet requests go upstream at once. Additional
reads wait asynchronously for up to two seconds for a slot, then receive 429.
Health has two separate slots. Set TRAFFIC_FLEET_INFLIGHT=16 to roll back
admission after restarting. Explicit environment overrides still take precedence.
Keep polling staggered and honor 429 Retry-After. Do not increase limits without
measuring peak memory and stale-feed behavior with representative payloads.
