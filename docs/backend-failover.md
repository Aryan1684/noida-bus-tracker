# Read-only emergency backend failover

Render is authoritative. Vercel standby reads a single Aiven PostgreSQL snapshot, not live upstream GPS. The backup is currently HTTP 503 and must not be considered operational until proven healthy.

## Provisioning (Aiven SQL owner, not Supabase)
Run on the existing Aiven ML database after reviewing access. Do not place credentials in GitHub.
```sql
CREATE TABLE IF NOT EXISTS public.tracker_standby_snapshot (
  id integer PRIMARY KEY CHECK (id = 1),
  captured_at timestamptz NOT NULL,
  buses jsonb NOT NULL CHECK (jsonb_typeof(buses) = 'array')
);
REVOKE ALL ON public.tracker_standby_snapshot FROM PUBLIC;
```
Create a dedicated login with a generated password via Aiven management; grant CONNECT to this database, USAGE on public and SELECT only on this table. Check inherited permissions; no writer credentials on Vercel. Set the reader connection string (TLS) as encrypted production STANDBY_DATABASE_URL in Vercel and redeploy standby. Do not copy the Render writer URL. Set STANDBY_SNAPSHOT_ENABLED=1 in Render only after the table and writer privileges are ready. Render uses existing ML_DATABASE_URL with cutover enabled. Verify the snapshot advances and standby /api/health and /api/buses return valid fresh-enough data, including numeric snapshot_age_seconds or age_seconds. If payload differs, do not enable until corrected. The backup refuses records older than 15 minutes; the frontend removes buses with unknown or over-one-hour fixes.

## Client behaviour
Netlify production web only. GET /api/buses and /api/buses/nearby may fail over on transport failures or 500/502/503/504, but never intentional maintenance or traffic_busy. Backup responses are clearly labelled last known. Nearby filtering is local on the public snapshot (no user coordinates sent to Vercel). Primary retry after 60–75 seconds; unavailable backup cooldown 30–40 seconds. Never replay writes. Android native clients need a separate release for equivalent routing; this PR does not release an APK. Frontend downtime from Netlify credits and upstream GPS outage are separate failure modes. No live collection on Vercel, so prolonged Render outages cannot be covered by this cache alone.

## Verification
Run Node frontend tests and backend CI; test public CORS, actual response shape, primary outage using mock network, maintenance, stale expiry, primary recovery and a failed backup. Keep production rollout gated until standby health verified.
