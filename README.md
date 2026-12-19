# Noida Bus Tracker

**Track electric buses across Noida and Greater Noida — on the web or Android.**

Noida Bus Tracker is an independent electric bus tracker that brings live GPS locations, nearby bus discovery, fleet maps and experimental arrival estimates into one place. It also covers Noida electric buses serving destinations outside the city.

[**Live website**](https://noidabus.netlify.app/) · [**Download Android beta**](https://noidabus.netlify.app/downloads/noida-bus-tracker.apk) · [Data sources](https://noidabus.netlify.app/data-sources.html) · [Release manifest](https://noidabus.netlify.app/downloads/android.json)

## Screenshots

<!-- public-site-screenshots -->

Live Fleet Map on desktop and mobile, captured with visible real bus markers and without requesting device location.

### Desktop view

![Desktop tracker](docs/screenshots/desktop.png)

### Mobile view

<img src="docs/screenshots/mobile.png" alt="Mobile tracker" width="390">

## Community & adoption

| Metric | Milestone |
| :--- | :--- |
| Tracked visitor identifiers | **700+** |
| Daily visitor identifiers (24–30 Nov 2026) | **22–76** |
| Platforms | Web and Android |
| Android release | Public beta |

Analytics snapshot, 1 December 2026: 746 distinct tracked visitor identifiers overall; 22–76 per completed calendar day (IST) from 24–30 November 2026. Identifiers are pseudonymous browser/app identifiers, not verified individual people.

## Features

- **Nearby buses:** Discover electric buses around your location and see their distance, speed and GPS freshness.
- **Fleet Map:** Explore the fleet on an interactive map with direction indicators and route context.
- **Live movement:** View recent genuine GPS fixes, speed history and experimental three-minute position forecasts.
- **Estimated arrival times:** See an approximate ETA to a likely next landmark when reliable movement and route evidence is available.
- **Android beta:** Track buses from a dedicated Flutter application with shared Fleet Map assets and direct APK downloads.
- **Admin dashboard:** Monitor web and app analytics, GPS ingestion, model validation, maintenance and Android update controls.

## Technology stack

| Layer | Technology |
| :--- | :--- |
| Web frontend | HTML, CSS, JavaScript |
| Mobile | Flutter, Dart |
| Backend | Python, FastAPI |
| Machine learning | scikit-learn, Random Forest |
| GPS and ML persistence | Aiven PostgreSQL |
| Analytics and maintenance | Supabase PostgreSQL |
| Deployment | Netlify, Render |
| CI and Android releases | GitHub Actions |
| Feedback and reports | Web3Forms |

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

GPS history and model artifacts are stored in Aiven; analytics and maintenance are in Supabase. [Live service health](https://noida-bus-tracker.onrender.com/api/health).

| Component | Responsibility |
| :--- | :--- |
| Render | API, GPS polling, in-memory snapshots, route inference, ETA, model training and inference |
| Supabase | `analytics_events` and `maintenance_settings`; original operational tables retained for rollback |
| Aiven | `bus_positions`, `gps_validation_log`, `ingestion_log`, `forecast_model_artifacts` |
| Web3Forms | Feedback and report contents; Supabase records related analytics events |

The GPS collector preserves a rolling four-hour live context and a 30-hour database-only archive for 24-hour ML training; the public speed graph remains 45 minutes. Forecasts are published with their exact source GPS fix. [Database migration and rollback guide](docs/database-migration.md).

## Machine learning & prediction

The supervised forecasting pipeline uses a 60-tree `RandomForestRegressor` to estimate a bus's north/east displacement three minutes ahead.

- **Inputs:** latitude, longitude, speed, four preceding GPS lags (displacement, elapsed time and speed), and cyclical time-of-day and weekday features in IST.
- **Training:** real subsequent GPS fixes nearest the 180-second horizon, within ±90 seconds, provide the targets.
- **Validation:** chronological split with training targets before an approximately 80% time cutoff and validation origins at or after it.
- **Promotion:** mean Euclidean position error must be at least 3% lower than a linear-motion baseline.

### Historical validation benchmark (legacy Supabase artifact)

| Metric | Result |
| :--- | ---: |
| Training samples | 2,034 |
| Validation samples | 340 |
| Random Forest mean position error | 0.5381 km |
| Linear-motion baseline error | 0.6753 km |
| Relative error reduction | **20.32%** |

Historical Supabase result, trained 1 December 2026 at 09:31 UTC; validation timestamps and median error were not recorded, and a verified Aiven result is not yet available. Fresh evaluations include dates, median errors and actual validation windows; see [forecast validation](docs/forecast-validation.md) for limitations.

ETA is a separate deterministic estimate using distance to a likely next landmark, a 1.2 distance factor and reliable speed; it is not the Random Forest's prediction target. Median ETA error has not yet been measured against actual arrivals. Forecasts may be unreliable near turns, detours and GPS signal gaps.

[Forecast implementation](Backend/services/forecast_training_service.py) · [API and ETA implementation](Backend/main.py)

## Reliability & security

- Live GPS collection and in-memory history can continue during an Aiven outage when the upstream feed remains available. Persistent history, retraining and enrichment may be interrupted; a valid cached model may still be usable.
- ETA and forecasts are withheld when their supporting evidence is insufficient or stale. Expired/unavailable upstream snapshots may produce HTTP 503; RAM history is lost on restart.
- There is no automatic write failover to Supabase during cutover. Rollback requires an explicit configuration change and reconciliation of new writes.
- The admin frontend uses Render's authenticated API, not direct Supabase access. An operator-entered admin token is held in session storage. Database credentials and backend secrets must never be embedded in public code.
- A 1 December 2026 database audit found RLS enabled on all six public tracker tables, with direct SELECT access denied to both `anon` and `authenticated`. Re-audit after schema changes.

### Operational monitoring

[Operations guide](docs/operations.md) — Aiven and Supabase storage, retention, write freshness and database read-only checks.

[GPS source policy review and outage handling](docs/margdarshi-access.md) · 19 December 2026

## Getting started

Requirements: Python version specified in `.python-version`, Node.js for frontend tests, and Flutter SDK for Android development.

```bash
git clone https://github.com/Aryan1684/noida-bus-tracker.git
cd noida-bus-tracker/Backend
python -m venv .venv
# Activate the environment for your shell.
python -m pip install -r requirements.txt
ALLOW_SQLITE_DEV=1 uvicorn main:app --reload
```

On PowerShell, set `$env:ALLOW_SQLITE_DEV = "1"` before running `uvicorn main:app --reload`. SQLite is an explicit local-development fallback.

From the repository root in a second terminal:

```bash
python -m http.server 8080 --directory frontend
```

| Local service | URL |
| :--- | :--- |
| Website | http://localhost:8080 |
| Backend | http://127.0.0.1:8000 |
| API documentation | http://127.0.0.1:8000/docs |

The frontend automatically selects the local API on localhost. See [API configuration](frontend/api-config.js) for other deployments. Production defaults to Render; remote previews use the `/fleet-data` proxy. Configure trusted CORS origins and proxy rules when deploying elsewhere. Never include secrets or accept arbitrary query-string API overrides.

## Environment configuration

See [`.env.example`](.env.example). Store production secrets in the backend hosting environment.

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | Legacy PostgreSQL connection / rollback source |
| `ANALYTICS_DATABASE_URL` | Supabase analytics and maintenance |
| `ML_DATABASE_URL` | Aiven PostgreSQL connection (TLS) |
| `ML_DATABASE_CUTOVER` | `1` enables Aiven GPS/ML storage |
| `ML_MIGRATION_SOURCE_URL` | Optional original GPS/ML migration source |
| `ADMIN_TOKEN` | Backend admin authentication |
| `MAPTILER_API_KEY` | Map and location search provider |
| `WEB3FORMS_FEEDBACK_KEY`, `WEB3FORMS_REPORT_KEY` | Submission keys |
| `GPS_REFRESH_INTERVAL_SECONDS` | GPS collector cadence, minimum 60 seconds |
| `GPS_HISTORY_MINUTES` | Rolling GPS history |
| `ALLOW_SQLITE_DEV` | Explicit local SQLite fallback |
| `ANALYTICS_SQLITE_PATH` | Optional local SQLite path |

## API overview

| Endpoint | Purpose |
| :--- | :--- |
| `GET /api/health` | Public service status, snapshot age and bus count |
| `GET /api/admin/health` | Authenticated database and collector diagnostics |
| `GET /api/livez` | Process liveness |
| `GET /api/maintenance` | Maintenance status |
| `GET /api/buses` | Live fleet |
| `GET /api/buses/nearby?lat=28.6&lon=77.3&radius=5` | Nearby buses |
| `GET /api/routes` | Route information |
| `POST /api/analytics/event` | Usage events |
| `POST /api/analytics/location-demand` | Explicitly opted-in area sharing |
| `POST /api/analytics/search-area` | Search area demand |

Admin endpoints require `X-Admin-Token`. Maintenance mode blocks tracker operations while leaving health, maintenance status and authorized controls accessible.

## Repository structure

| Directory | Contents |
| :--- | :--- |
| `frontend/` | Website, Fleet Map, admin and APK distribution |
| `Backend/` | FastAPI, GPS ingestion, analytics and ML services |
| `mobile/` | Flutter Android application |
| `supabase/` | Database migrations and security |
| `scripts/` | Release integrity and automation utilities |
| `tests/`, `Backend/tests/` | Regression tests |
| `.github/workflows/` | CI, Android builds and release publishing |
| `docs/` | Operational documentation |

## Android beta & releases

Download the APK directly from the [website](https://noidabus.netlify.app/). GitHub Actions builds it from [`mobile/`](mobile/) and publishes the release version, file size and SHA-256 in the [release manifest](https://noidabus.netlify.app/downloads/android.json).

Verify the downloaded APK:

```bash
sha256sum noida-bus-tracker.apk
# macOS: shasum -a 256 noida-bus-tracker.apk
# PowerShell: Get-FileHash .\noida-bus-tracker.apk -Algorithm SHA256
```

A matching checksum verifies consistency with the published manifest, not an independent security audit. [Android release guide](docs/android-release.md).

## Testing

From the repository root:

```bash
cd Backend
python -m unittest discover -s tests -v
cd ..
node --test tests/*.test.mjs
python -m unittest discover -s tests -p test_android_release_sync.py
```

CI checks JavaScript syntax, unit tests, Flutter analysis and Android builds. Live GPS, accessibility and real-device behavior require additional manual verification.

## Privacy & disclaimer

General usage analytics is enabled. Optional GPS-area sharing is initially off; when explicitly enabled, user-initiated location requests share a broad approximately 5 km area and a pseudonymous visitor identifier for separate web/app demand maps. Search destinations are counted separately. The API suppresses GPS-demand map cells with fewer than three distinct consenting identifiers per platform, and legacy approximate-location cells with fewer than three identifiers. Search-destination counts are separate and are not GPS-location shares. Automatic IP geolocation has been removed.

[Privacy notice](https://noidabus.netlify.app/privacy.html) · [Data sources and limitations](https://noidabus.netlify.app/data-sources.html)

Noida Bus Tracker is an independent project, not affiliated with UPSRTC or any government department. Live positions and arrival estimates depend on upstream GPS availability and are not official dispatch information.

## License

[MIT License](LICENSE) for original project code. Third-party libraries, maps, upstream GPS data, trademarks and assets are subject to their respective terms.

### Feedback email failover

Feedback is accepted only when Web3Forms or the independent Brevo email provider confirms submission acceptance. Set `BREVO_API_KEY`, `FEEDBACK_FROM_EMAIL` (authorized sender), and `FEEDBACK_ADMIN_EMAIL` (admin recipient) on the backend to enable the fallback. No new feedback message content is written to the database. Only a tracking receipt is stored after email acceptance when persistent storage is available. The previous inbox table, if created, is left intact and protected to avoid deleting existing submissions. A timeout at one provider followed by acceptance at another can result in duplicate email with the same reference. Provider acceptance does not guarantee inbox delivery. If both channels fail, the user receives a retryable error.

New web and Android-source feedback forms use `/api/feedback/v2` with required validated email, and send a fixed acknowledgement through Brevo after admin email acceptance. The legacy endpoint remains compatible with installed older APKs. Configure a verified sender address in Brevo, activate transactional sending, and use the admin recipient as reply-to. Acknowledgement failure never invalidates accepted feedback. No email addresses enter analytics or receipt storage.

Feedback tracking supports received, under review, planned, released and rejected. Rejected requires an admin-authored public-facing reason (1–500 characters). The reason is stored with the receipt, displayed only for rejected status on the private reference link, and cleared when another status is saved. Existing receipt rows are preserved by an additive migration. Do not include personal data or internal secrets in rejection reasons.

Anonymous bus issue reports from web and existing Android APKs use `/api/report`. Web3Forms remains primary; if it fails, Brevo sends the report to `FEEDBACK_ADMIN_EMAIL`. No reporter email, acknowledgement or tracking receipt is required. Success means an email provider accepted the report, not guaranteed inbox delivery.
