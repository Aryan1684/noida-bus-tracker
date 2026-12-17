# Draft: split API and GPS/ML processing

Default BACKEND_ROLE=monolith preserves current production behavior. This is an
opt-in portability change, not a deployment or free-tier quota workaround.
Choose hosting and runtimes permitted by their provider. Do not rotate accounts
to evade service limits, and do not rely on external pings to guarantee uptime.

## Proposed roles

- API: existing public hostname, analytics, feedback, geocoding, app version and
  maintenance controls. It forwards fleet/nearby, health, ingestion and forecast
  admin routes to the processing service. Existing mobile URLs remain unchanged.
- Processing: GPS collector, history sync, enrichment, ML training and fleet
  queries. Only /api/livez is public; allowlisted data routes require a shared
  server-side token. Existing admin routes still require the admin token.
- Both need the same ML/analytics database configuration, including the current
  cutover settings. The processing role needs the current GPS credentials.
  Keep credentials in service environment settings, not GitHub or client code.

## Configuration (examples only)

API: BACKEND_ROLE=api, TRACKER_WORKER_URL=https://your-processing-host.example,
TRACKER_WORKER_TOKEN=<strong random secret>.
Processing: BACKEND_ROLE=processing, TRACKER_WORKER_TOKEN=<same secret>.
Use one process per service. Do not run two live collectors against the same
production database. Processing mode acquires a PostgreSQL session advisory lock before starting any
collector. A guarded monolith can opt in with ENABLE_COLLECTOR_GUARD=1. Use a
direct/session-mode ML database connection, not a transaction pooler. Loss of
the session/lock terminates the process. This is not write fencing and does not
protect old unguarded code; stop old collectors explicitly. A guarded rolling
deploy may fail if the previous process is still running, so use stop/start.
Shared fleet cache and standby snapshot replication remain follow-up work.

## Rollout gates

1. CI, local tests and isolated staging with nonproduction database/credentials.
2. Verify protected worker endpoints, maintenance, admin training, location
   labels, history/freshness, ML forecasts, version policy and CORS on both apps.
3. Benchmark both memory peaks under training and concurrent API reads.
4. Confirm hosting plan supports intended continuous workloads.
5. Schedule a controlled cutover: stop old monolith collector before enabling
   production processing collector. Do not run a second worker against production
   while the old collector is running. Switch existing public service to API
   mode only after worker is healthy. Brief outage possible.
6. Rollback: stop processing first, restore existing public service to monolith.
   Do not change APK, notification policy or database routing.

On a worker transport failure the API returns a retryable 503, never fabricates
an empty or fresh fleet. The worker's existing stale-data behavior remains.
Liveness is not readiness: /api/livez is cheap; /api/health checks GPS freshness
on the processing service. API health aggregation and a durable last-known fleet
fallback are follow-up work. A manual training POST is never automatically retried.

## Primary load controls

API forwarding caps public requests at six concurrent calls, four MiB per decoded public response, and four concurrent regular admin calls plus one separate expensive report/training call (eight MiB maximum per admin response). Excess requests receive 429 with Retry-After. This bounds proxy buffering, not total process RAM. Route observation reports and migration status live on the processing service. Optional OFFLOAD_ADMIN_REPORTS=1 on API moves analytics/mobile analytics dashboard reads to processing; event ingestion remains local. Leave this off until worker training/analytics peak memory is measured. The worker serializes expensive admin report/manual-training requests; automatic trainer can still overlap. Use /api/admin/backend-status and /api/admin/processing-status with the existing admin token to compare process RSS. RSS excludes other processes and is not the Render container memory metric. No automatic account switching.
