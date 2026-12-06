# Vercel emergency standby (phase 1)
Independent FastAPI function. Read-only, no GPS collector, no model training, no write retries. It serves **last known** bus positions for up to 15 minutes from the real upstream snapshot timestamp. It cannot continue live collection after Render fails. It fails closed if maintenance status is unknown or database connection is missing.
 
Before enabling public failover:
1. Provision the snapshot table on Aiven and dedicated SELECT-only database credentials for the snapshot and maintenance table (Supabase). Configure STANDBY_DATABASE_URL and STANDBY_MAINTENANCE_DATABASE_URL as secret Vercel environment variables. No admin/database owner credentials.
2. Add an opt-in background publisher in Render, with monotonic snapshot timestamp and a strict public bus field allowlist. Test it on staging. Do not publish user or analytics data. Verify maintenance gate and expiry.
3. Confirm the Vercel health and fleet endpoints show last-known data and accurate age. Test database failure and stale snapshot rejection.
4. Add frontend read-only failover on confirmed primary outage, not maintenance/version gates or analytics writes. Test failback. Keep the same website address. Do not ship Android APK automatically.
5. Verify Vercel plan eligibility and quotas. Keep standby independent from primary availability; shared database and upstream remain common failure points.

Phase 1 is deliberately unconnected to production. No DB changes, secret transfer, automatic failover, fresh GPS collection, admin or analytics backup.
