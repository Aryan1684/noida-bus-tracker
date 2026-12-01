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

PostgreSQL stores rolling GPS history, analytics and maintenance data. Optional separate Aiven GPS/ML and Supabase analytics connections are documented in [docs/database-migration.md](docs/database-migration.md). SQLite is explicitly enabled only for local development. The collector captures real GPS fixes independently of enrichment and maintains a configurable 30–45 minute window (45 minutes by default).

## What the ML does

The background collector obtains upstream MARGDARSHI GPS fixes, normalizes timestamps and preserves recent real readings. The supervised three-minute forecast model (`RandomForestRegressor` in `Backend/services/forecast_training_service.py`) learns from recent GPS motion history to estimate a future position. Candidate models are evaluated on a later time window against a simple motion baseline and promoted only if validation criteria are met. Forecasts are not shown when inputs are insufficient or stale. Route context, direction and ETA also use deterministic GPS/mapped-route logic; not every displayed estimate is a machine-learning result. The speed-history chart displays genuine timestamped measurements, not model forecasts. Forecasts may be wrong, especially near turns, detours or signal gaps.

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
| DATABASE_URL | Persistent PostgreSQL connection string |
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
