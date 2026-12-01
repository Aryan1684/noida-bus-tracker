# Architecture and operations

## System architecture

```mermaid
flowchart TD
    W["Web / Netlify"] --> R["Render / FastAPI"]
    M["Android / Flutter"] --> R
    G["MARGDARSHI GPS feed"] --> R
    R --> S["Supabase / Analytics and maintenance"]
    R --> A["Aiven / GPS history and ML artifacts"]
    R --> F["Web3Forms / Feedback and reports"]
```

With the ML database cutover enabled, the platform separates user analytics from GPS and model storage:

| Component | Responsibility |
| :--- | :--- |
| Render | API, GPS polling, in-memory snapshots, route inference, ETA, model training and inference |
| Supabase | `analytics_events` and `maintenance_settings`; original operational tables retained for rollback |
| Aiven | `bus_positions`, `gps_validation_log`, `ingestion_log`, `forecast_model_artifacts` |
| Web3Forms | Feedback and report contents; Supabase records related analytics events |

The GPS collector preserves a configurable rolling 30–45 minute history (45 minutes by default). [Database migration and rollback guide](database-migration.md).

## Reliability & security

- Live GPS collection and in-memory history can continue during an Aiven outage when the upstream feed remains available. Persistent history, retraining and enrichment may be interrupted; a valid cached model may still be usable.
- ETA and forecasts are withheld when their supporting evidence is insufficient or stale. Expired/unavailable upstream snapshots may produce HTTP 503; RAM history is lost on restart.
- There is no automatic write failover to Supabase during cutover. Rollback requires an explicit configuration change and reconciliation of new writes.
- The admin frontend uses Render's authenticated API, not direct Supabase access. An operator-entered admin token is held in session storage. Database credentials and backend secrets must never be embedded in public code.
- A 1 December 2026 database audit found RLS enabled on all six public tracker tables, with direct SELECT access denied to both `anon` and `authenticated`. Re-audit after schema changes.

### Operational monitoring

Recommended Supabase alerts: database size at 350 MB / 425 MB (70% / 85% of the Free-plan 500 MB database quota); physical disk utilization at 70% / 85%; no real analytics events for 3 / 5 days; and read-only mode or failed writes. Event inactivity is a proxy, not a prediction of provider pausing. The Free-plan physical disk limit is distinct from the database quota; consult [Supabase database limits](https://supabase.com/docs/guides/platform/database-size) and [project pausing](https://supabase.com/docs/guides/platform/free-project-pausing).

Read-only operator checks:

```sql
SELECT pg_database_size(current_database()) AS database_bytes,
       current_setting('transaction_read_only') AS read_only;
SELECT max(event_time) AS latest_analytics_event
FROM public.analytics_events;
```

Monitor externally so a paused database cannot silence the check. Use the provider dashboard for actual physical disk usage, and never create synthetic analytics events to prevent inactivity.

## Environment configuration

See [`.env.example`](../.env.example). Store production secrets in the backend hosting environment.

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | Legacy PostgreSQL connection / rollback source |
| `ANALYTICS_DATABASE_URL` | Supabase analytics and maintenance |
| `ML_DATABASE_URL` | Aiven PostgreSQL connection (TLS) |
| `ML_DATABASE_CUTOVER` | Set to `1` only when ready for migration |
| `ML_MIGRATION_SOURCE_URL` | Optional original GPS/ML migration source |
| `ADMIN_TOKEN` | Backend admin authentication |
| `MAPTILER_API_KEY` | Map and location search provider |
| `WEB3FORMS_FEEDBACK_KEY`, `WEB3FORMS_REPORT_KEY` | Submission keys |
| `GPS_REFRESH_INTERVAL_SECONDS` | GPS collector cadence |
| `GPS_HISTORY_MINUTES` | Rolling GPS history |
| `ALLOW_SQLITE_DEV` | Explicit local SQLite fallback |
| `ANALYTICS_SQLITE_PATH` | Optional local SQLite path |

## API overview

| Endpoint | Purpose |
| :--- | :--- |
| `GET /api/health` | Public service health summary |
| `GET /api/admin/health` | Authenticated detailed health and storage configuration |
| `GET /api/livez` | Process liveness |
| `GET /api/maintenance` | Maintenance status |
| `GET /api/buses` | Live fleet |
| `GET /api/buses/nearby?lat=28.6&lon=77.3&radius=5` | Nearby buses |
| `GET /api/routes` | Route information |
| `POST /api/analytics/event` | Usage events |
| `POST /api/analytics/location-demand` | Explicitly opted-in area sharing |
| `POST /api/analytics/search-area` | Search area demand |

Admin endpoints require `X-Admin-Token`. Maintenance mode blocks tracker operations while leaving health, maintenance status and authorized controls accessible.

### Database verification

Authenticated `/api/admin/health` reports the cutover flag, migration readiness and cached live read-only probes for both databases (provider, connectivity, check time and latest observed event timestamp). These probes are not executed for each public request. A connected database with an old latest event timestamp is not proof of fresh writes. Aiven hosts storage; Render performs computation. Supabase keeps legacy GPS tables temporarily for rollback. Compare timestamps in both databases before removing any old data.

### Credential protection

RLS and revoked client grants restrict the Data API roles; privileged Postgres connections may bypass RLS. Store `DATABASE_URL`, `ML_DATABASE_URL`, `ANALYTICS_DATABASE_URL`, and admin secrets in Render environment settings. Never ship them to a browser or APK, or commit them. The API config file is public. Use separate least-privileged backend roles where operational schema migration permits. Run the repository credential scan; it checks for credential-bearing PostgreSQL URLs and assignments, not every possible secret or obfuscation. If a credential was exposed, rotate it first, then remediate git history and deployments. Do not print secret values in scan reports.

The authenticated GPS demand map suppresses cells with fewer than three distinct consenting identifiers per platform; legacy location cells also require three identifiers. Search counts are separate. See the README for both providers' read-only monitoring queries.

[Operations guide](operations.md) contains the provider-specific monitoring SQL and health endpoint usage.
