# Noida Bus Tracker

Independent tracker for electric buses across Noida and Greater Noida, on the web and Android. Explore live GPS locations, nearby buses, fleet maps, speed history and experimental arrival estimates.

[**Live website**](https://noidabus.netlify.app/) · [**Download Android beta**](https://noidabus.netlify.app/downloads/noida-bus-tracker.apk) · [Data sources](https://noidabus.netlify.app/data-sources.html) · [Release manifest](https://noidabus.netlify.app/downloads/android.json)

**700+ tracked visitor identifiers · 22–76 daily identifiers (24–30 November 2026).** Analytics snapshot on 1 December 2026: 746 distinct pseudonymous browser/app identifiers, not verified individual people.

## Features

Nearby electric buses, interactive Fleet Map, genuine recent speed readings, experimental three-minute position forecasts, Flutter Android beta and an admin dashboard. See the [live tracker](https://noidabus.netlify.app/) for the actual interface. Actual desktop/mobile screenshots can be captured by the [public-site screenshot workflow](.github/workflows/site-screenshots.yml); no fabricated screenshots are included.

## Screenshots

<!-- public-site-screenshots -->

Desktop and mobile views captured from the public website by CI, without requesting device location.

![Desktop tracker](docs/screenshots/desktop.png)

![Mobile tracker](docs/screenshots/mobile.png)

## Architecture

```mermaid
flowchart LR
    W[Web / Netlify] --> R[Render / FastAPI]
    M[Android / Flutter] --> R
    G[MARGDARSHI GPS] --> R
    R --> S[Supabase / Analytics and controls]
    R --> A[Aiven / GPS and ML storage]
```

With `ML_DATABASE_CUTOVER=1` and a successful migration, Aiven stores operational GPS and model data; Supabase stores analytics and maintenance. The earlier production health response supplied by the operator indicated cutover=true and ready, and Supabase's latest legacy GPS fix was 1 December 2026 09:53:26 UTC while analytics advanced to 12:50 UTC. Current Render settings and Aiven writes remain independently unverified. Render runs the collector, training and inference. GPS history is retained for 30–45 minutes (45 by default). [Architecture, configuration, reliability and monitoring](docs/architecture.md) · [Migration and rollback](docs/database-migration.md).

The Random Forest estimates displacement three minutes ahead using recent motion and calendar features. Candidate promotion requires a lower held-out mean position error than a linear baseline. Short-window metrics are not all-day accuracy; the legacy benchmark is documented separately from new Aiven evaluations. [Model and evaluation details](docs/forecast-validation.md).

| Path | Contents |
|---|---|
| `frontend/` | Web tracker, Fleet Map, admin, direct APK |
| `Backend/` | FastAPI, ingestion, analytics, ML |
| `mobile/` | Flutter Android app |
| `scripts/` | Integrity and security checks |
| `supabase/` | Database migrations |
| `tests/`, `Backend/tests/` | Regression tests |
| `docs/` | Architecture and operating guides |

## Run locally

From the repository root, install the Python version in `.python-version` and Flutter for Android development.

```bash
cd Backend
python -m venv .venv
# Activate the virtual environment for your shell.
python -m pip install -r requirements.txt
ALLOW_SQLITE_DEV=1 uvicorn main:app --reload
```

In a second terminal from the repository root:

```bash
python -m http.server 8080 --directory frontend
```

Open http://localhost:8080. API docs: http://127.0.0.1:8000/docs. SQLite is an explicit development fallback; on PowerShell use `$env:ALLOW_SQLITE_DEV = "1"`. Configure the public API base in [frontend/api-config.js](frontend/api-config.js), backend secrets using [`.env.example`](.env.example), and keep database URLs out of the browser and git.

## Android beta

Built from [mobile/](mobile/) by [GitHub Actions](.github/workflows/mobile-build.yml). The website displays the release version and SHA-256. Verify against the [manifest](https://noidabus.netlify.app/downloads/android.json) with `sha256sum noida-bus-tracker.apk` or PowerShell `Get-FileHash noida-bus-tracker.apk -Algorithm SHA256`. Matching checksums are not an independent security audit. [Maintainer release guide](docs/android-release.md).

## Tests and privacy

Run `python -m unittest discover -s tests -v` from Backend and `node --test tests/*.test.mjs` from the root. CI checks migration, application and release integrity; browser and device verification remain necessary.

[Privacy notice](https://noidabus.netlify.app/privacy.html) · [Data sources and limitations](https://noidabus.netlify.app/data-sources.html). Optional GPS-area sharing is off by default; general analytics and search-area counts are separate. Independent project, not affiliated with UPSRTC or a government department. GPS/ETA estimates are not official dispatch information.

## License

[MIT](LICENSE) for original project code; third-party assets, data and services retain their own terms.
