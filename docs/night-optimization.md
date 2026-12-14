# Backend night optimization

The existing IST website sleep configuration (default 00:30–04:45) is the single schedule. Disabling it or using the admin wake override returns the backend to daytime intervals; no separate cron or timezone. Each worker checks the cached effective sleep state at most once per second during its wait, so it does not wait out a five-minute night interval after wake. The normal collector, database sync and training eligibility check resume without restarting Render.

| Operation | Day | Night |
|---|---|---|
| GPS collection | 30 s | 300 s |
| GPS persistence | 15 s | 300 s |
| Hydration | 300 s | 900 s |
| Cleanup | 300 s | 900 s |
| Training eligibility | 120 s | paused |
| Retraining interval | 3600 s | no new training |

An already-running training transaction is allowed to complete safely. New manual training is blocked with HTTP 409 during sleep; use admin wake first. At wake the trainer checks eligibility immediately, not necessarily retraining unless due. Retention (30h database, 4h RAM, 24h training origins), graph (45m), route observations and model artifacts are preserved. Night GPS sampling continues; the Android nearby API can return last-known locations, with a 360-second snapshot grace window and existing 120-second freshness rule. Forecasts are suppressed when stale, not invented. Fleet map remains unavailable during website sleep. Database is not disconnected; periodic health checks, analytics, feedback and occasional route observations continue. Exact fresh GPS availability depends on upstream response and processing time; in-flight calls finish normally. No APK changes. Admin night-sleep API reports effective backend intervals.
