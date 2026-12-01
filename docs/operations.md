# Operations guide

## Database monitoring

Recommended Supabase alerts: database size at 350 MB / 425 MB (70% / 85% of the Free-plan 500 MB database quota); physical disk utilization at 70% / 85%; no real analytics events for 3 / 5 days; and read-only mode or failed writes. Event inactivity is a proxy, not a prediction of provider pausing. The Free-plan physical disk limit is distinct from the database quota; consult [Supabase database limits](https://supabase.com/docs/guides/platform/database-size) and [project pausing](https://supabase.com/docs/guides/platform/free-project-pausing).

**Supabase — read-only operator checks:**

```sql
SELECT pg_database_size(current_database()) AS database_bytes,
       current_setting('transaction_read_only') AS read_only;
SELECT max(event_time) AS latest_analytics_event
FROM public.analytics_events;
```

**Aiven — read-only operator checks:**

Run these SELECT statements using the usual Aiven connection. Leave the session settings unchanged so the reported read-only flag reflects normal operation. The GPS table stores Unix seconds as `DOUBLE PRECISION`; analytics events in Supabase use timestamps. The schema check below confirms the GPS column type before conversion.

```sql
SELECT pg_database_size(current_database()) AS database_bytes,
       current_setting('transaction_read_only') AS read_only;
SELECT relname AS table_name,
       pg_total_relation_size(relid) AS total_bytes
FROM pg_stat_user_tables
WHERE schemaname = 'public' AND relname IN
 ('bus_positions', 'gps_validation_log', 'ingestion_log', 'forecast_model_artifacts')
ORDER BY total_bytes DESC;
SELECT data_type FROM information_schema.columns
WHERE table_schema='public' AND table_name='bus_positions' AND column_name='event_time';
SELECT to_timestamp(min(event_time)) AS oldest_fix,
       to_timestamp(max(event_time)) AS newest_fix,
       count(*) AS retained_fixes
FROM public.bus_positions;
```

Alert on a read-only database, stale GPS writes despite a fresh upstream feed, or oldest retained fixes substantially older than the configured rolling window. Monitor Aiven storage at 70% and 85% of its actual provisioned quota; relation size can include reclaimed pages and indexes, so check physical disk and vacuum metrics separately.

Monitor externally so a paused database cannot silence the check. Use the provider dashboard for actual physical disk usage, and never create synthetic analytics events to prevent inactivity.


## Status API

The public `/api/health` returns only `status`, `snapshot_age_seconds`, and `bus_count`. For detailed database provider, migration, connectivity and latest-event diagnostics, use `/api/admin/health` with your operator token in the `X-Admin-Token` header. Never place the token in a URL. Use `/api/admin/forecast-model` for the dated candidate evaluation and active model provenance. The normal training action is `POST /api/admin/forecast-model/train` (authenticated); it can retain the old model if the new one fails promotion. The public health status remains degraded if configured storage or the collector is unhealthy. Check disk usage directly on provider dashboards; relation sizes are not physical disk usage.

The GPS SQL is exercised in CI against the actual migration DDL in a disposable PostgreSQL instance. CI does not establish that production Aiven was queried or that its schema has not drifted.
