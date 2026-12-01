# Noida Bus Tracker

Independent web and Android tracker for Noida and Greater Noida electric buses, including buses serving destinations outside the city. GPS availability, route context and ETA are estimates, not official dispatch information.

**[Live website](https://noidabus.netlify.app/)** · **[Android beta APK](https://noidabus.netlify.app/downloads/noida-bus-tracker.apk)** · [Release manifest](https://noidabus.netlify.app/downloads/android.json) · [Data sources](https://noidabus.netlify.app/data-sources.html)

## Architecture

| Path | Purpose |
|---|---|
| `frontend/` | Static HTML, CSS, JavaScript, nearby tracker, Fleet Map, admin UI and direct APK distribution (Netlify). |
| `Backend/` | FastAPI API (Render), GPS ingestion, movement and ETA enrichment, analytics and maintenance. |
| `mobile/` | Flutter Android app; the release workflow builds its APK and bundles shared Fleet Map assets from the frontend. |
| `scripts/` | Release verification utilities, including the APK manifest integrity check. |
| `supabase/` | PostgreSQL migration files, including tracker-table access protections. |
| `tests/`, `Backend/tests/` | Frontend and backend regression tests. |
| `.github/workflows/` | Automated tests, Android build and release publishing. |

The split deployment uses Render for API and ML computation, Supabase for analytics and maintenance, and Aiven PostgreSQL for GPS/ML persistence when `ML_DATABASE_CUTOVER=1`.

```mermaid
flowchart TD
    W["Netlify website / admin"] --> R["Render FastAPI"]
    M["Android app"] --> R
    G["MARGDARSHI GPS feed"] --> R
    R --> S["Supabase: analytics and maintenance"]
    R --> A["Aiven: GPS history, validation, ingestion and model artifacts"]
    R --> F["Web3Forms: feedback and bus reports"]
```

| Store | Data |
|---|---|
| Supabase (`ANALYTICS_DATABASE_URL`) | `analytics_events` (web/app usage and report/feedback event counts), `maintenance_settings` (maintenance and Android update controls). The original operational tables are retained for rollback. |
| Aiven (`ML_DATABASE_URL`) | `bus_positions`, `gps_validation_log`, `ingestion_log`, `forecast_model_artifacts` after successful cutover. |
| Render | GPS polling, in-memory snapshots and rolling history, route inference, ETA calculation, model training and inference. |
| Web3Forms | Submitted feedback and report contents; the analytics database records related usage events, not a dedicated reports table. |

The collector captures genuine GPS fixes independently of persistence and maintains a configurable 30–45 minute window (45 minutes by default). SQLite is explicitly enabled only for local development. See [database migration and rollback](docs/database-migration.md).

### Database outages and security

If Aiven fails, upstream GPS polling and bounded in-memory history can continue independently; public requests use cached direct snapshots rather than waiting on database operations. Persistent history hydration/writes and retraining can fail, and enrichment or forecasts may be unavailable (a valid cached model may still be usable). ETA is withheld when GPS is stale, movement history is insufficient, or the route/next stop or speed is unreliable. A stale or expired upstream snapshot is a separate failure: stale data is marked, and unavailable snapshots can produce an HTTP 503. RAM history is lost on worker restart. There is no automatic write failover to Supabase during cutover; rollback requires an explicit configuration change and later reconciliation. See [collector](Backend/services/prediction_collector.py), [GPS service](Backend/services/gps_service.py) and [API](Backend/main.py).

The admin frontend uses Render's authenticated API with an operator-entered `X-Admin-Token` held in session storage; it does not connect directly to Supabase. Keep the token and all database URLs out of shipped source/bundles. As checked on 2026-12-01, all six public tracker tables in the Supabase project had RLS enabled and neither `anon` nor `authenticated` had SELECT grants. Re-audit permissions after schema changes.

### Supabase capacity and activity monitoring

The Free plan includes a 500 MB database quota, separate from its fixed 2 GB physical disk; read-only protection currently starts at 95% disk usage. Low activity over seven days can trigger pausing. See [database/disk limits](https://supabase.com/docs/guides/platform/database-size) and [project pausing](https://supabase.com/docs/guides/platform/free-project-pausing).

Recommended operational alerts: database size at 70% (350 MB) and 85% (425 MB) of quota; physical disk usage at 70% and 85% in the provider dashboard; no real analytics events for 3 days (warning) or 5 days (urgent); immediate investigation of read-only or failed writes. Event inactivity is only a proxy for provider activity, not a prediction of the exact pause date. Supabase also emails the project owner before pausing. Monitor from outside the database, since a paused database cannot report its own status. The following read-only checks are suitable for an operator or external monitor; they are not a configured notification service:

```sql
SELECT pg_database_size(current_database()) AS database_bytes,
       current_setting('transaction_read_only') AS read_only;
SELECT max(event_time) AS latest_analytics_event
FROM public.analytics_events;
```

Use the provider dashboard for actual physical disk usage (SQL database size excludes WAL and other disk usage). Do not create synthetic analytics events to avoid inactivity.

## What the ML does

The supervised three-minute position forecast is implemented in [forecast_training_service.py](Backend/services/forecast_training_service.py).

- **Inputs:** current latitude, longitude and speed; four preceding GPS lags with north/east displacement, elapsed time and speed; cyclical time of day and weekday in IST.
- **Method:** a 60-tree `RandomForestRegressor` predicts north/east displacement 180 seconds ahead. Training targets come from actual later GPS fixes nearest that horizon (within ±90 seconds).
- **Evaluation:** chronological split with training targets before the approximately 80% time cutoff and validation origins at or after it. Mean Euclidean position error in kilometres is compared with extrapolating recent movement. A candidate is promoted only when its mean error is at least 3% lower than that baseline.

**Measured historical benchmark:** the retained legacy Supabase model artifact trained on 2026-12-01 at 09:31 UTC recorded 2,034 training samples and 340 validation samples. Mean position error was **0.5381 km**, versus **0.6753 km** for the linear-motion baseline (20.32% lower, calculated from the recorded errors). These are stored evaluation results, not a newly run benchmark or confirmation of the current Aiven artifact.

ETA is a separate deterministic estimate, not the Random Forest's prediction target: the API uses straight-line distance to a likely next landmark, a 1.2 distance factor, and a reliable current or historical speed. It suppresses estimates when GPS or route evidence is inadequate. No measured median ETA error is available; evaluating it requires matching logged estimates with actual subsequent arrivals. The speed-history chart contains genuine timestamped measurements. Forecasts may be wrong near turns, detours and signal gaps.

## Local development

Requirements: Python version in `.python-version`; Flutter SDK for Android.

```bash
cd Backend
python -m venv .venv
# Activate the environment for your shell.
python -m pip install -r requirements.txt
ALLOW_SQLITE_DEV=1 uvicorn main:app --reload
```

API: http://127.0.0.1:8000/; interactive docs: /docs.

In a second terminal:

```bash
python -m http.server 8080 --directory frontend
```

Open http://localhost:8080. The frontend defaults to the local API on localhost; configure `frontend/api-config.js` for other deployments. The value is a public API base URL, never a secret. Remote preview deployments default to the existing /fleet-data proxy; production defaults to Render. For a different backend, configure its CORS allowlist and any hosting proxy rules as needed. Do not pass the API URL through untrusted query parameters.

## Configuration

Use hosting environment variables for backend secrets. See `.env.example`.

| Variable | Purpose |
|---|---|
| DATABASE_URL | Legacy PostgreSQL connection and rollback source |
| ANALYTICS_DATABASE_URL | Supabase analytics and maintenance connection |
| ML_DATABASE_URL | Aiven GPS/ML connection (TLS) |
| ML_DATABASE_CUTOVER | Set to `1` only when ready to migrate/use Aiven |
| ML_MIGRATION_SOURCE_URL | Optional original GPS/ML migration source |
| ADMIN_TOKEN | Admin API authentication secret |
| MAPTILER_API_KEY | Map/location search provider key |
| WEB3FORMS_FEEDBACK_KEY, WEB3FORMS_REPORT_KEY | Feedback/report submission keys |
| GPS_REFRESH_INTERVAL_SECONDS | Collector cadence |
| GPS_HISTORY_MINUTES | Rolling GPS history, 30–45 minutes |
| ALLOW_SQLITE_DEV | Explicit development-only SQLite fallback |
| ANALYTICS_SQLITE_PATH | Optional local SQLite path |

## Key API endpoints

`GET /api/health`, `/api/livez`, `/api/maintenance`, `/api/buses`, `/api/buses/nearby?lat=28.6&lon=77.3&radius=5`, `/api/routes`. Analytics uses `POST /api/analytics/event`, `/api/analytics/location-demand` (explicit opt-in) and `/api/analytics/search-area`. Admin endpoints require `X-Admin-Token`; never embed this secret in frontend code.

Maintenance mode blocks tracker operations while leaving maintenance status, health and authorized admin controls available.

## Android beta and integrity

The APK is built from [mobile/](mobile/) by [GitHub Actions](.github/workflows/mobile-build.yml). The website displays the published version, file size and SHA-256 from the [release manifest](https://noidabus.netlify.app/downloads/android.json). After downloading, compare the file checksum using `sha256sum noida-bus-tracker.apk` (Linux), `shasum -a 256 noida-bus-tracker.apk` (macOS), or `Get-FileHash .\noida-bus-tracker.apk -Algorithm SHA256` (PowerShell). A matching hash verifies consistency with the manifest, not that the APK has been independently audited. Maintainer release instructions: [docs/android-release.md](docs/android-release.md).

## Privacy

General usage analytics is enabled. Optional GPS-area sharing is initially off and can be changed in the website or app; when enabled, user-initiated location requests send a broad approximately 5 km cell and pseudonymous visitor identifier for separate web/app demand maps. Selected search destinations are counted separately. Legacy approximate-location aggregates use a minimum of three distinct identifiers; current broad-area demand counts may include one. Automatic IP geolocation was removed. See the [privacy notice](https://noidabus.netlify.app/privacy.html).

## Tests

```bash
cd Backend
python -m unittest discover -s tests -v
cd ..
node --test tests/*.test.mjs
python -m unittest discover -s tests -p test_android_release_sync.py
```

GitHub Actions checks JavaScript syntax, unit tests, Flutter analysis and Android build. These do not replace real-device testing, accessibility testing or live GPS verification.

## License

[MIT](LICENSE) for original project code. Third-party libraries, maps, upstream GPS data, trademarks and assets remain subject to their respective licenses and provider terms. No affiliation with UPSRTC or any government department.
