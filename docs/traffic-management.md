# Traffic management — phase 1

The GPS collector remains the only upstream fetcher. The public fleet and nearby endpoints reuse one assembled fleet for up to two seconds per process, invalidated by the upstream feed check/count change. Nearby distance/radius filtering remains request-specific. No location-specific responses are shared or cached at a CDN. Existing no-store headers, stale GPS rules, maintenance controls and Android version enforcement remain in place. A successful cached assembly can be up to the TTL older than an uncached response; failures are not cached.

## Controls

| Environment variable | Default |
|---|---:|
| TRAFFIC_GUARD_ENABLED | 1 |
| TRAFFIC_FLEET_CACHE_SECONDS | 2 (0 disables, max 5) |
| TRAFFIC_FLEET_INFLIGHT | 16 |
| TRAFFIC_ANALYTICS_INFLIGHT | 8 |
| TRAFFIC_GEOCODING_INFLIGHT | 4 |
| TRAFFIC_GEOCODING_PER_SECOND | 4 |
| TRAFFIC_VERSION_INFLIGHT | 4 |
| TRAFFIC_SUBMISSION_INFLIGHT | 2 |

Concurrency limits reject overload with HTTP 429 and Retry-After: 5, rather than queuing indefinitely. Geocoding also has a process-wide token bucket; this is not a guarantee of upstream provider quota compliance. Do not identify clients by arbitrary forwarded IP headers. These are process-local limits, not a distributed rate limiter or DDoS protection. Health, maintenance, admin and preflight requests are exempt. Keep separate upstream quota controls.

Authenticated GET /api/admin/traffic (X-Admin-Token) reports accepted/rejected counts, in-flight work, limits and cache hit/miss counters since startup. It does not collect IPs or coordinates. Do not expose the admin token to public code.

## Test and rollout

1. Run Backend unit tests, frontend regression tests and CI. Confirm Android legacy blocking, maintenance, CORS, cache expiry and snapshot staleness.
2. Use a dedicated staging Render service with a recorded/synthetic GPS feed and isolated staging DBs; no public upstream calls, production analytics or production credentials. Run from repository root: `STAGING_API_URL=https://your-staging-service.onrender.com k6 run scripts/load-test-traffic.js`. Start with a short smoke run before the full ramp.
3. Monitor p95/p99 latency, 429/5xx rate, CPU, RAM, DB connections, GPS collector freshness, and bytes transferred. Proposed fleet target: p95 <500ms and >=99.9% successful responses. Verify nearby results and app/web retry behavior manually; never assume passing a synthetic test proves actual capacity.
4. If results fail, tune concurrency/cache and instance resources on staging, retest, and review before deployment. Do not enable multiple collectors inadvertently when scaling workers. Rollback: set TRAFFIC_GUARD_ENABLED=0 and TRAFFIC_FLEET_CACHE_SECONDS=0, or revert the PR. No database migration or APK release is required for phase 1.

## Phase 2

- Normal Nearby Buses, Fleet Map and Android source polling uses shared wall-clock 10-second cycles, with a stable random per-client phase inside each cycle to distribute network load. Separate enrichment polls are disabled; maintenance, background suspension and backoff are retained. Pressure intervals are measured after each successful response, with no rounding to the 10-second grid; normal alignment resumes on recovery. This is synchronized cadence, not an identical simultaneous request timestamp or a new upstream GPS fix every 10 seconds. At 75% or 90% fleet admission occupancy, successful responses advise 30s or 45s respectively via X-Tracker-Poll-After. HTTP 429/503 triggers exponential backoff up to 120s (or longer Retry-After, bounded to 300s), and stops the Nearby-to-Fleet fallback on overload. Hidden tabs avoid automatic fleet requests.
- Android source applies the same pressure signals, backoff and background suspension. Existing installed APKs do not gain this behaviour until a deliberate release. No APK or notice is published by this PR.
- Admin Traffic Control panel samples authenticated process counters every 15 seconds while visible. Counts reset on restart and are not visitors, global CPU or distributed metrics.
- General analytics queue drains at most 20 available events per burst and reuses a PostgreSQL connection, preserving one commit per event and rollback isolation. Synchronous GPS-demand/search-area acknowledgements still require committed writes. The bounded memory queue is best-effort, not durable; disconnects or restarts can lose general events. No schema or privacy changes.

Remaining work: verify regression CI, browser and Android behaviour, isolated staging capacity, upstream geocoding quota, distributed/edge abuse controls, durable analytics delivery, full DB pooling and infrastructure scaling. Do not merge until tested. No public production load test.

Public fleet and nearby APIs exclude GPS fixes aged 3,600 seconds or more, using the original GPS timestamp, not request time. Web and Android source also locally expire visible records during outages; a fresh valid fix is eligible again automatically. Unknown GPS times retain existing unknown/stale treatment when age cannot be established. Raw ingestion and ML history are unchanged.
