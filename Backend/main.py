import base64
from functools import wraps
import json
import math
import os
import re
import requests
import threading
import time

from services.table_security import secure_tracker_table
from services import feedback_receipts, feedback_email, night_sleep, seasonal_config
from services.history_config import GPS_HISTORY_SECONDS, GPS_HISTORY_MINUTES, LIVE_HISTORY_SECONDS, LIVE_HISTORY_MINUTES, ROUTE_PREDICTION_SECONDS, ROUTE_PREDICTION_MINUTES, FORECAST_TRAINING_HISTORY_MINUTES, FORECAST_INPUT_HISTORY_MINUTES
from services.gps_timestamp import public_bus_visible
from services.validation_service import is_local_electric_bus

from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, Query, HTTPException, Header, Response
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, Field, EmailStr
from fastapi.middleware.cors import CORSMiddleware
from services.payloads import FleetCompression
from services.android_timeline import AndroidTimeline
from services.approach_eta import with_approach_eta, with_stop_distance
from services import settings_pool, shared_state, runtime_metrics
from services.analytics_service import verify_monitor_token
from datetime import datetime, timezone

from services.gps_service import get_cached_direct_live_buses, get_direct_bus_histories, get_noida_electric_buses, refresh_direct_snapshot, refresh_noida_electric_buses
from services.prediction_collector import collector_running, start_collector, stop_collector, optimization_status
from utils.distance import calculate_distance
from services.direction_service import ROUTES, LANDMARKS, update_bus_history
from services.analytics_service import dashboard as get_analytics_dashboard, mobile_dashboard as get_mobile_analytics_dashboard, record_consented_location, record_location_demand, record_search_area, record_event, verify_admin_token, _connect as analytics_connect, _init_db as init_analytics_db, DATABASE_URL as ANALYTICS_DATABASE_URL
from services.gps_service import get_ingestion_stats, get_direct_snapshot_status, retain_route_estimate
from services.database_config import CONFIG as DATABASE_CONFIG
from services.ml_database_migration import migration_status
from services.database_health import database_health, start_database_health, stop_database_health
from services.traffic_control import TrafficGuardMiddleware, fleet_cache, traffic_gate
from services.traffic_history import traffic_history
from services import fleet_redis
from services.public_stops import public_stop
from services.stop_names import stop_text
from services import android_push, gps_outage
from services.stationary_stops import sector90_parking
from services.backend_role import BackendRoleMiddleware, read_config, offload_reports, process_rss_bytes
from services.collector_guard import CollectorElection, start_collector_guard

BACKEND_CONFIG = read_config()
BACKEND_ROLE = BACKEND_CONFIG[0]
election = (CollectorElection() if BACKEND_ROLE == "processing"
            and os.getenv("ENABLE_COLLECTOR_ELECTION") == "1" else None)
if BACKEND_ROLE != "monolith" and not (DATABASE_CONFIG["ml"] and ANALYTICS_DATABASE_URL):
    raise ValueError("Split backend requires shared PostgreSQL ML and analytics databases")

# API-only mode never executes local fleet or training endpoints. Avoid loading
# sklearn and its native dependencies into the public API process at startup.
if BACKEND_ROLE != "api":
    from services.forecast_training_service import forecast_model_status, predict_three_minute, train_forecast_model, training_progress, forecast_for_fix, forecast_matches_fix

from services.maptiler_standby import browser_config, geocode_get, geocode_key

MAPTILER_API_KEY = os.getenv("MAPTILER_API_KEY")
WEB3FORMS_API = "https://api.web3forms.com/submit"
_location_label_cache = {}
_location_label_cache_lock = threading.Lock()
_last_nominatim_lookup_at = 0.0
LOCATION_LABEL_CACHE_SECONDS = 1800
LOCATION_LABEL_CACHE_LIMIT = 300
MOBILE_VERSION_POLICY_URL = "https://raw.githubusercontent.com/Aryan1684/noida-bus-tracker/main/mobile/app_version.json"
MOBILE_VERSION_POLICY_CACHE_SECONDS = 60
HARD_ANDROID_MINIMUM = "2.0.2"
_mobile_version_policy_lock = threading.Lock()
_mobile_version_policy_cache = {
    "checked_at": 0.0,
    "latest_version": os.getenv("LATEST_MOBILE_APP_VERSION", "2.1.13"),
    "legacy_notice_version": None,
    "published_sha256": "",
    "published_bytes": None,
    "minimum_version": os.getenv("MINIMUM_MOBILE_APP_VERSION", "1.0.0"),
    "message": "Update Noida Bus Tracker to continue.",
    "download_url": "https://noidabus.netlify.app/downloads/noida-bus-tracker.apk",
}


def _version_tuple(value):
    parts = [int(part) for part in re.findall(r"\d+", str(value or ""))[:3]]
    return tuple((parts + [0, 0, 0])[:3])


def _release_version_policy():
    now = time.monotonic()
    with _mobile_version_policy_lock:
        if now - _mobile_version_policy_cache["checked_at"] < MOBILE_VERSION_POLICY_CACHE_SECONDS:
            return dict(_mobile_version_policy_cache)

        try:
            response = requests.get(
                MOBILE_VERSION_POLICY_URL + "?_=" + str(int(time.time())),
                headers={"Cache-Control": "no-cache"},
                timeout=2,
            )
            response.raise_for_status()
            payload = response.json()
            if isinstance(payload, dict):
                _mobile_version_policy_cache["optional_release"] = payload.get("optional_release")
                legacy = payload.get("latest_version")
                _mobile_version_policy_cache["legacy_notice_version"] = legacy if isinstance(legacy, str) and re.fullmatch(r"\d+\.\d+\.\d+", legacy) and legacy != "0.0.0" else None
                for key in ("latest_version", "minimum_version", "message", "download_url", "published_sha256"):
                    value = payload.get("published_version", payload.get(key)) if key == "latest_version" else payload.get(key)
                    if isinstance(value, str) and value.strip():
                        _mobile_version_policy_cache[key] = value.strip()
                if isinstance(payload.get("published_bytes"), int):
                    _mobile_version_policy_cache["published_bytes"] = payload["published_bytes"]
        except (requests.RequestException, ValueError):
            pass

        _mobile_version_policy_cache["checked_at"] = now
        return dict(_mobile_version_policy_cache)


WEBSITE_ANDROID_MANIFEST = "https://noidabus.netlify.app/downloads/android.json"
WEBSITE_ANDROID_APK = "https://noidabus.netlify.app/downloads/noida-bus-tracker.apk"
WEBSITE_ANDROID_INSTALL_APK = "https://noidabus.netlify.app/downloads/noida-bus-tracker-install.apk"
WEBSITE_ANDROID_GUIDE = "https://noidabus.netlify.app/android-update.html"
_website_release_lock = threading.Lock()
_website_release_cache = {"checked_at": 0.0, "release": None}

def _website_release(force=False):
    """Live-site metadata only; never substitute an unpublished GitHub version."""
    now = time.monotonic()
    with _website_release_lock:
        if not force and now - _website_release_cache["checked_at"] < 60:
            return _website_release_cache["release"]
        release = None
        try:
            response = requests.get(WEBSITE_ANDROID_MANIFEST + "?t=" + str(time.time_ns()),
                                    headers={"Cache-Control": "no-cache"}, timeout=3)
            response.raise_for_status()
            data = response.json()
            if (isinstance(data, dict) and re.fullmatch(r"\d+\.\d+\.\d+", str(data.get("version","")))
                and re.fullmatch(r"[a-f0-9]{64}", str(data.get("sha256","")))
                and type(data.get("bytes")) is int and 0 < data["bytes"] < 150000000
                and type(data.get("build_number")) is int and data["build_number"] > 0):
                release = {key: data[key] for key in ("version","sha256","bytes","build_number")}
                if data.get("apk_path") == "/downloads/noida-bus-tracker-install.apk" and data.get("signing_migration_from") == "2.1.15":
                    release["migration"] = True
        except (requests.RequestException, ValueError, TypeError):
            pass
        _website_release_cache.update(checked_at=time.monotonic(), release=release)
        return release

def _release_ready(release, live):
    return bool(live and release.get("latest_version") == live["version"]
                and release.get("published_sha256") == live["sha256"]
                and release.get("published_bytes") == live["bytes"])

def _optional_release():
    """Offer the website build only when Netlify matches the signed release."""
    release = _release_version_policy()
    card = release.get("optional_release")
    if not isinstance(card, dict) or card.get("enabled") is not True:
        return None
    if card.get("version") != release.get("latest_version"):
        return None
    if not isinstance(card.get("message"), str) or not 0 < len(card["message"].strip()) <= 300:
        return None
    return card if _release_ready(release, _website_release()) else None


def _verified_download_version():
    """Confirm current source and Netlify agree, and the APK is reachable at the expected size."""
    release = _release_version_policy()
    live = _website_release(force=True)
    if not _release_ready(release, live):
        raise HTTPException(status_code=409, detail="Website APK is not synchronized with the latest published release. No notice or new forced update was sent.")
    try:
        response = requests.head((WEBSITE_ANDROID_INSTALL_APK if live.get("migration") else WEBSITE_ANDROID_APK) + "?v=" + live["version"] + "&sha=" + live["sha256"],
                                 headers={"Cache-Control":"no-cache","Accept-Encoding":"identity"},
                                 allow_redirects=True, timeout=5)
        response.raise_for_status()
        if int(response.headers.get("Content-Length","0")) != live["bytes"]:
            raise ValueError("APK size mismatch")
    except (requests.RequestException, ValueError, TypeError):
        raise HTTPException(status_code=503, detail="The public APK could not be verified. No update rules were changed.")
    return live["version"]

def _get_mobile_version_policy():
    release = _release_version_policy()
    settings = get_cached_maintenance_settings()
    live = _website_release()
    minimum = max(HARD_ANDROID_MINIMUM, release["minimum_version"], key=_version_tuple)
    configured = settings.get("android_minimum")
    # Do not escalate an existing floor to an APK the website cannot currently serve.
    if configured and _version_tuple(configured) > _version_tuple(minimum) and (not live or _version_tuple(configured) <= _version_tuple(live["version"])):
        minimum = configured
    target_version = settings.get("android_target_version")
    targets = settings.get("android_targets", [])
    # A targeted forced-update rule stays pinned until the admin edits it.
    if not live or not target_version or _version_tuple(target_version) > _version_tuple(live["version"]):
        targets = []
    announced = settings.get("android_notice_version")
    notice = announced if live and announced and _version_tuple(announced) <= _version_tuple(live["version"]) else None
    return {"latest_version": live["version"] if live else minimum,
            "minimum_version": minimum, "required_versions": targets,
            "target_version": target_version, "notice_version": notice,
            "notice_message": settings.get("android_notice_message") if notice else None,
            "download_url": WEBSITE_ANDROID_GUIDE if live and live.get("migration") else WEBSITE_ANDROID_APK,
            "message": f"Install Android version {minimum} or later to continue.",
            "published_version": release["latest_version"],
            "website_version": live["version"] if live else None,
            "release_ready": _release_ready(release, live),
            "configured_minimum": configured,
            "configured_targets": settings.get("android_targets", []),
            "announced_version": announced,
            "legacy_notice_version": release.get("legacy_notice_version"),
            "legacy_notice_configured": bool(os.getenv("LEGACY_NOTICE_GITHUB_TOKEN", "").strip())}



MAINTENANCE_DEFAULT_MESSAGE = "We are making a few improvements. Please check back shortly."
_maintenance_cache = {
    "enabled": False,
    "message": MAINTENANCE_DEFAULT_MESSAGE,
    "updated_at": None,
    "expires_at": None,
}
_maintenance_cache_lock = threading.RLock()
_maintenance_schema_lock = threading.Lock()
_maintenance_schema_ready = False
_maintenance_refresh_stop = threading.Event()
_maintenance_refresh_thread = None
_maintenance_last_error = None
MAINTENANCE_REFRESH_SECONDS = 10
WEB3FORMS_FEEDBACK_KEY = os.getenv("WEB3FORMS_FEEDBACK_KEY")
WEB3FORMS_REPORT_KEY = os.getenv("WEB3FORMS_REPORT_KEY")


class FeedbackSubmission(BaseModel):
    rating: str = Field(max_length=20)
    feedback_type: str = Field(max_length=50)
    message: str = Field(max_length=1500)
    time: str | None = Field(default=None, max_length=80)


class ContactFeedbackSubmission(FeedbackSubmission):
    idempotency_key: str | None = Field(default=None, max_length=100)
    email: EmailStr = Field(max_length=254)


class ReportSubmission(BaseModel):
    bus_id: str = Field(max_length=80)
    report_type: str = Field(max_length=50)
    value: str | None = Field(default=None, max_length=100)
    note: str | None = Field(default=None, max_length=500)
    consent: str = Field(max_length=20)
    time: str | None = Field(default=None, max_length=80)


def submit_web3forms(access_key: str | None, payload: dict, timeout=10):
    if not access_key:
        raise HTTPException(status_code=500, detail="Web3Forms is not configured")

    try:
        response = requests.post(
            WEB3FORMS_API,
            json={"access_key": access_key, **payload},
            headers={"Accept": "application/json"},
            timeout=timeout
        )
        data = response.json()
    except (requests.RequestException, ValueError) as error:
        print("Web3Forms transport failure: " + type(error).__name__, flush=True)
        raise HTTPException(status_code=502, detail="Email delivery service unavailable")

    if not response.ok or not isinstance(data, dict) or data.get("success") is not True:
        print("Web3Forms rejected submission: HTTP " + str(response.status_code), flush=True)
        raise HTTPException(status_code=502, detail="Email delivery service rejected the submission")

    return {"success": True}

app = FastAPI(title="Noida Electric Bus Tracker")
app.include_router(android_push.router)
app.add_middleware(BackendRoleMiddleware, config=BACKEND_CONFIG, election=election,
                   cache_allowed=lambda: not get_cached_maintenance_settings().get("enabled"))
if BACKEND_ROLE != "processing":
    app.add_middleware(AndroidTimeline)
app.add_middleware(FleetCompression)
app.add_middleware(TrafficGuardMiddleware)
app.add_middleware(shared_state.SubmissionLimit)
app.add_middleware(runtime_metrics.Observe)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://noidabus.netlify.app",
        "https://nimble-cocada-1c8db5.netlify.app",
        "http://localhost:5500",
        "http://127.0.0.1:5500",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8080",
        "http://127.0.0.1:8080",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        *[origin.strip() for origin in os.getenv("TRACKER_CORS_ORIGINS", "").split(",") if origin.strip()],
    ],
    allow_origin_regex=r"https://.*\.run\.app",
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Idempotency-Key", "Content-Type", "Cache-Control", "X-Admin-Token", "X-App-Version", "X-App-Platform"],
    expose_headers=["Retry-After", "X-Tracker-Poll-After"],
)



def _unsupported_android_request(request):
    """Identify versioned Android requests and legacy unversioned native Dart tracking calls."""
    version = request.headers.get("x-app-version", "").strip()
    platform = request.headers.get("x-app-platform", "").strip().lower()
    if version and platform in ("", "android") and re.fullmatch(r"\d{1,6}\.\d{1,6}\.\d{1,6}", version):
        return _version_tuple(version) < _version_tuple(HARD_ANDROID_MINIMUM)
    # Before version headers were introduced, native Flutter tracking requests
    # used Dart's HTTP user-agent. Do not classify ordinary browsers/WebViews
    # or other public API consumers as old Android apps.
    dart = bool(re.match(r"^Dart/", request.headers.get("user-agent", ""), re.I))
    return (not version and dart and platform in ("", "android")
            and not request.headers.get("origin")
            and request.url.path in ("/api/buses", "/api/buses/nearby", "/api/maintenance"))

def _android_upgrade_response(maintenance_status=False):
    message = ("Update required: This version of Noida Bus Tracker is no longer supported. "
               "Install the latest version from noidabus.netlify.app to continue live bus tracking.")
    return JSONResponse(status_code=200 if maintenance_status else 503,
        content={"enabled": True, "maintenance": True, "update_required": True,
                 "minimum_version": HARD_ANDROID_MINIMUM, "message": message,
                 "download_url": WEBSITE_ANDROID_APK, "expires_at": None, "updated_at": None},
        headers={"Cache-Control": "no-store", "Vary": "X-App-Version, X-App-Platform, User-Agent"})

@app.middleware("http")
async def enforce_maintenance_and_disable_caching(request, call_next):
    path = request.url.path
    if (getattr(request, "method", "GET") != "OPTIONS"
            and path.startswith("/api/") and not path.startswith("/api/admin/")
            and path not in {"/api/app-experience", "/api/android-download", "/api/android-version", "/api/health", "/api/livez", "/api/feedback", "/api/feedback/v2"}
            and _unsupported_android_request(request)):
        # Legacy clients already understand the maintenance response envelope.
        # This is scoped to an outdated request, not global maintenance mode.
        return _android_upgrade_response(maintenance_status=path == "/api/maintenance")
    maintenance_exempt_paths = {
        "/api/app-experience", "/api/maintenance", "/api/web-status", "/api/health", "/api/livez", "/api/feedback", "/api/feedback/v2", "/api/feedback-status", "/api/android-version", "/api/android-download",
    }
    if path.startswith("/api/") and path not in maintenance_exempt_paths and not path.startswith("/api/admin/") and getattr(request, "method", "GET") != "OPTIONS":
        maintenance = gps_outage.overlay(get_cached_maintenance_settings(raw=True))
        if maintenance.get("enabled"):
            return JSONResponse(
                status_code=503,
                content={
                    "maintenance": True,
                    "message": maintenance.get("message") or "The tracker is temporarily unavailable during maintenance.",
                    "expires_at": maintenance.get("expires_at"),
                },
                headers={"Retry-After": "30", "Cache-Control": "no-store"},
            )

    response = await call_next(request)
    if path.startswith("/api/buses"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    return response


def _night_optimization_active():
    state = get_cached_maintenance_settings()
    return bool(state.get("enabled") and state.get("kind") == "sleep")


@app.on_event("startup")
def startup_live_gps_collector():
    runtime_metrics.start_tracing()
    if (BACKEND_ROLE == "processing" and not election) or (BACKEND_ROLE == "monolith" and os.getenv("ENABLE_COLLECTOR_GUARD", "").lower() in {"1", "true", "yes"}):
        start_collector_guard(DATABASE_CONFIG["ml"])
    start_maintenance_status_refresh()
    if BACKEND_ROLE != "api":
        def activate():
            start_collector(enrich=_enrich_nearby_buses_with_history, night_mode=_night_optimization_active,
                            observe=gps_outage.Monitor(_record_gps_status).observe)
        if election:
            election.start(DATABASE_CONFIG["ml"], activate)
        else:
            activate()
    if BACKEND_ROLE == "api":
        threading.Thread(target=gps_outage.watch_worker, name="gps-worker-freshness", daemon=True,
                         args=(BACKEND_CONFIG, os.getenv("TRACKER_BACKUP_WORKER_URL", "").strip().rstrip("/"),
                               _maintenance_refresh_stop, _night_optimization_active, _record_gps_status)).start()
    start_database_health()
    if BACKEND_ROLE != "processing":
        threading.Thread(target=android_push.verify_on_startup, name="fcm-validation", daemon=True).start()
        traffic_history.start()


@app.on_event("shutdown")
def shutdown_live_gps_collector():
    if election:
        election.stop()
    if BACKEND_ROLE != "api":
        stop_collector()
    stop_database_health()
    if BACKEND_ROLE != "processing":
        traffic_history.shutdown()
    _maintenance_refresh_stop.set()
    worker = _maintenance_refresh_thread
    if worker and worker.is_alive():
        worker.join(timeout=1)
    settings_pool.shutdown()


@app.get("/")
def root():
    return {
        "message": "Noida Electric Bus Tracker API is running",
        "status": "ok",
        "data_source": "MARGDARSHI",
        "live_gps_collector_running": collector_running(),
        "features": {
            "nearby_buses": True,
            "gps_freshness": True,
            "route_matching": True,
            "eta_estimates": True,
            "movement_prediction": True,
            "last_stop_estimates": True,
            "location_search": True,
            "feedback": bool(WEB3FORMS_FEEDBACK_KEY),
            "bus_reports": bool(WEB3FORMS_REPORT_KEY),
            "admin_analytics": bool(os.getenv("ADMIN_TOKEN_HASH") or os.getenv("ADMIN_TOKEN")),
        },
    }




class MaintenanceUpdate(BaseModel):
    enabled: bool
    message: str | None = Field(default=None, max_length=300)
    duration_minutes: int | None = Field(default=60, ge=1, le=10080)


def _ensure_maintenance_table(connection):
    if ANALYTICS_DATABASE_URL:
        with connection.cursor() as cursor:
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS maintenance_settings (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    enabled BOOLEAN NOT NULL DEFAULT FALSE,
                    message VARCHAR(300) NOT NULL DEFAULT 'We are making a few improvements. Please check back shortly.',
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    expires_at BIGINT
                )
            """)
            cursor.execute("ALTER TABLE maintenance_settings ADD COLUMN IF NOT EXISTS expires_at BIGINT")
            cursor.execute("ALTER TABLE maintenance_settings ADD COLUMN IF NOT EXISTS android_targets TEXT")
            cursor.execute("ALTER TABLE maintenance_settings ADD COLUMN IF NOT EXISTS android_minimum VARCHAR(32)")
            cursor.execute("ALTER TABLE maintenance_settings ADD COLUMN IF NOT EXISTS android_target_version VARCHAR(32)")
            cursor.execute("ALTER TABLE maintenance_settings ADD COLUMN IF NOT EXISTS android_notice_version VARCHAR(32)")
            cursor.execute("ALTER TABLE maintenance_settings ADD COLUMN IF NOT EXISTS android_notice_message TEXT")
            cursor.execute("ALTER TABLE maintenance_settings ADD COLUMN IF NOT EXISTS night_sleep_config TEXT")
            cursor.execute("ALTER TABLE maintenance_settings ADD COLUMN IF NOT EXISTS seasonal_events TEXT")
            cursor.execute("ALTER TABLE maintenance_settings ADD COLUMN IF NOT EXISTS gps_outage TEXT")
            cursor.execute("ALTER TABLE maintenance_settings ADD COLUMN IF NOT EXISTS gps_recovery TEXT")
            secure_tracker_table(cursor, "maintenance_settings")
            cursor.execute("""
                INSERT INTO maintenance_settings (id, enabled)
                VALUES (1, FALSE) ON CONFLICT (id) DO NOTHING
            """)
    else:
        connection.execute("""
            CREATE TABLE IF NOT EXISTS maintenance_settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                enabled INTEGER NOT NULL DEFAULT 0,
                message TEXT NOT NULL DEFAULT 'We are making a few improvements. Please check back shortly.',
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                expires_at INTEGER
            )
        """)
        columns = {row[1] for row in connection.execute("PRAGMA table_info(maintenance_settings)").fetchall()}
        if "android_targets" not in columns:
            connection.execute("ALTER TABLE maintenance_settings ADD COLUMN android_targets TEXT")
        if "android_minimum" not in columns:
            connection.execute("ALTER TABLE maintenance_settings ADD COLUMN android_minimum TEXT")
        for name in ("android_target_version", "android_notice_version", "android_notice_message"):
            if name not in columns:
                connection.execute(f"ALTER TABLE maintenance_settings ADD COLUMN {name} TEXT")
        if "night_sleep_config" not in columns:
            connection.execute("ALTER TABLE maintenance_settings ADD COLUMN night_sleep_config TEXT")
        if "seasonal_events" not in columns:
            connection.execute("ALTER TABLE maintenance_settings ADD COLUMN seasonal_events TEXT")
        if "gps_recovery" not in columns:
            connection.execute("ALTER TABLE maintenance_settings ADD COLUMN gps_recovery TEXT")
        if "gps_outage" not in columns:
            connection.execute("ALTER TABLE maintenance_settings ADD COLUMN gps_outage TEXT")
        if "expires_at" not in columns:
            connection.execute("ALTER TABLE maintenance_settings ADD COLUMN expires_at INTEGER")
        connection.execute("INSERT OR IGNORE INTO maintenance_settings (id, enabled) VALUES (1, 0)")


def _ensure_maintenance_schema_once(connection):
    global _maintenance_schema_ready
    if _maintenance_schema_ready:
        return
    with _maintenance_schema_lock:
        if _maintenance_schema_ready:
            return
        _ensure_maintenance_table(connection)
        connection.commit()
        _maintenance_schema_ready = True


def _maintenance_row():
    init_analytics_db()
    with settings_pool.checkout(ANALYTICS_DATABASE_URL, analytics_connect) as connection:
        _ensure_maintenance_schema_once(connection)
        with connection.cursor() if ANALYTICS_DATABASE_URL else _sqlite_cursor(connection) as cursor:
            cursor.execute("SELECT enabled, message, updated_at, expires_at, android_minimum, android_targets, android_target_version, android_notice_version, android_notice_message, night_sleep_config, gps_outage, gps_recovery FROM maintenance_settings WHERE id = 1")
            row = cursor.fetchone()
        if row is None:
            return {
                "enabled": False,
                "message": MAINTENANCE_DEFAULT_MESSAGE,
                "updated_at": None,
                "expires_at": None,
            }
        enabled, message, updated_at, expires_at = bool(row[0]), row[1], row[2], row[3]
        now_ms = int(time.time() * 1000)
        if enabled and expires_at is not None and int(expires_at) <= now_ms:
            if ANALYTICS_DATABASE_URL:
                with connection.cursor() as cursor:
                    cursor.execute("UPDATE maintenance_settings SET enabled = FALSE, updated_at = NOW() WHERE id = 1")
            else:
                connection.execute("UPDATE maintenance_settings SET enabled = 0, updated_at = CURRENT_TIMESTAMP WHERE id = 1")
            connection.commit()
            enabled = False
        return {
            "enabled": enabled,
            "message": message,
            "updated_at": str(updated_at) if updated_at is not None else None,
            "expires_at": int(expires_at) if expires_at is not None else None,
            "gps_outage": row[10],
            "gps_recovery": row[11],
            "android_minimum": row[4],
            "android_targets": row[5].split(",") if row[5] else [],
            "android_target_version": row[6],
            "android_notice_version": row[7],
            "android_notice_message": row[8],
            "night_sleep_config": night_sleep.config(json.loads(row[9]) if row[9] else None),
        }


def get_cached_maintenance_settings(raw=False):
    with _maintenance_cache_lock:
        state = dict(_maintenance_cache)
    expires_at = state.get("expires_at")
    if state.get("enabled") and expires_at is not None and int(expires_at) <= int(time.time() * 1000):
        state["enabled"] = False
        with _maintenance_cache_lock:
            _maintenance_cache["enabled"] = False
    if not raw and not state.get("enabled") and "night_sleep_config" in state:
        sleep = night_sleep.effective(state["night_sleep_config"])
        if sleep["active"]:
            state.update(enabled=True, kind="sleep", message=sleep["message"] + " Live tracking is taking its scheduled nightly nap.", expires_at=sleep["end_at"], sleep_start_at=sleep["start_at"], sleep_lines=sleep["lines"])
    return state if raw else gps_outage.overlay(state)


def _record_gps_status(down):
    if bool(get_cached_maintenance_settings(raw=True).get("gps_outage")) == down:
        return
    with settings_pool.checkout(ANALYTICS_DATABASE_URL, analytics_connect) as connection:
        _ensure_maintenance_schema_once(connection)
        with connection.cursor() if ANALYTICS_DATABASE_URL else _sqlite_cursor(connection) as cursor:
            gps_outage.persist(cursor, bool(ANALYTICS_DATABASE_URL), down)
        connection.commit()
    refresh_maintenance_cache()


def refresh_maintenance_cache():
    global _maintenance_last_error
    try:
        state = _maintenance_row()
    except Exception as error:
        error_type = type(error).__name__
        if _maintenance_last_error != error_type:
            print(f"Maintenance status refresh failed: {error_type}", flush=True)
            _maintenance_last_error = error_type
        return get_cached_maintenance_settings()

    _maintenance_last_error = None
    with _maintenance_cache_lock:
        _maintenance_cache.update(state)
    return dict(state)


def _maintenance_status_refresh_loop():
    submitted = None
    while not _maintenance_refresh_stop.wait(MAINTENANCE_REFRESH_SECONDS):
        refresh_maintenance_cache()
        if BACKEND_ROLE == "processing" or _maintenance_last_error:
            continue
        state = get_cached_maintenance_settings()
        notice = gps_outage.bulletin(state)
        if not notice or notice[0] == submitted:
            continue
        try:
            event, title, body = notice
            started, incident = event.split(":")
            if state.get("gps_outage") and gps_outage.quiet_hours(time.time()):
                continue
            if time.time() - int(started) > 300:
                continue
            msg = android_push.Message(id=incident, title=title, body=body)
            android_push.submit(msg, outage=True)
            submitted = event
        except Exception as error:
            if getattr(error, "status_code", None) in (409, 502):
                submitted = event
            print(f"GPS notification status: {type(error).__name__}", flush=True)


def start_maintenance_status_refresh():
    global _maintenance_refresh_thread
    _maintenance_refresh_stop.clear()
    refresh_maintenance_cache()
    if _maintenance_refresh_thread is None or not _maintenance_refresh_thread.is_alive():
        _maintenance_refresh_thread = threading.Thread(
            target=_maintenance_status_refresh_loop,
            name="maintenance-status-refresh",
            daemon=True,
        )
        _maintenance_refresh_thread.start()


def read_maintenance_settings():
    return get_cached_maintenance_settings()


class _sqlite_cursor:
    def __init__(self, connection):
        self.connection = connection
    def __enter__(self):
        self.cursor = self.connection.cursor()
        return self.cursor
    def __exit__(self, exc_type, exc, tb):
        self.cursor.close()


def write_maintenance_settings(enabled: bool, message: str | None, duration_minutes: int | None = 60):
    init_analytics_db()
    connection = analytics_connect()
    clean_message = (message or "We are making a few improvements. Please check back shortly.").strip()[:300]
    if not clean_message:
        clean_message = "We are making a few improvements. Please check back shortly."
    expires_at = int(time.time() * 1000) + int(duration_minutes or 60) * 60 * 1000 if enabled else None
    try:
        _ensure_maintenance_schema_once(connection)
        if ANALYTICS_DATABASE_URL:
            with connection.cursor() as cursor:
                cursor.execute("""
                    INSERT INTO maintenance_settings (id, enabled, message, updated_at, expires_at)
                    VALUES (1, %s, %s, NOW(), %s)
                    ON CONFLICT (id) DO UPDATE SET
                        enabled = EXCLUDED.enabled,
                        message = EXCLUDED.message,
                        updated_at = NOW(),
                        expires_at = EXCLUDED.expires_at
                """, (enabled, clean_message, expires_at))
        else:
            connection.execute("""
                INSERT INTO maintenance_settings (id, enabled, message, updated_at, expires_at)
                VALUES (1, ?, ?, CURRENT_TIMESTAMP, ?)
                ON CONFLICT(id) DO UPDATE SET
                    enabled = excluded.enabled,
                    message = excluded.message,
                    updated_at = CURRENT_TIMESTAMP,
                    expires_at = excluded.expires_at
            """, (1 if enabled else 0, clean_message, expires_at))
        connection.commit()
    finally:
        connection.close()
    with _maintenance_cache_lock:
        _maintenance_cache.update({
            "enabled": bool(enabled),
            "message": clean_message,
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "expires_at": expires_at,
        })
    return get_cached_maintenance_settings()


@app.get("/api/maintenance")
def public_maintenance_status():
    settings = gps_outage.overlay(get_cached_maintenance_settings(raw=True))
    return {key: settings.get(key) for key in ("enabled","message","updated_at","expires_at")}


@app.get("/api/web-status")
def public_web_status(response: Response):
    response.headers["Cache-Control"] = "no-store"
    settings = read_maintenance_settings()
    return {**{key: settings.get(key) for key in ("enabled","message","updated_at","expires_at","kind","sleep_start_at","sleep_lines")}, "server_time": int(time.time()*1000)}


class AndroidMinimum(BaseModel):
    required_versions: list[str] | None = Field(None, max_length=100)
    minimum_version: str | None = Field(..., pattern=r"^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$")


# PhonePe and website binaries in these releases send identical headers.
SHARED_ANDROID_BUILDS = frozenset({"2.1.16", "2.1.17"})


@app.get("/api/android-version")
def public_android_version(response: Response, x_app_version: str | None = Header(default=None)):
    response.headers["Cache-Control"] = "no-store"
    response.headers["Vary"] = "X-App-Version"
    offer = _optional_release() if isinstance(x_app_version, str) and re.fullmatch(r"[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}", x_app_version) else None
    # A scoped release supersedes any older saved announcement, never a mandatory rule.
    scoped = bool(offer and offer.get("from_version"))
    eligible = bool(offer and _version_tuple(offer.get("from_version")) <= _version_tuple(x_app_version) < _version_tuple(offer["version"]))
    if not eligible:
        offer = None
    if x_app_version in SHARED_ANDROID_BUILDS:
        # Store and website builds share a header. Never force a store upgrade.
        if offer:
            return {"latest_version": offer["version"], "minimum_version": HARD_ANDROID_MINIMUM,
                    "notice_version": offer["version"], "notice_message": offer["message"],
                    "download_url": WEBSITE_ANDROID_GUIDE, "message": None}
        # A valid minimum replaces any previously cached admin block.
        return {"latest_version": x_app_version, "minimum_version": HARD_ANDROID_MINIMUM,
                "notice_version": None, "notice_message": None,
                "download_url": None, "message": None}
    policy = _get_mobile_version_policy()
    if scoped and not eligible:
        policy.update(notice_version=None, notice_message=None)
    if offer and _version_tuple(policy["notice_version"]) < _version_tuple(offer["version"]):
        policy.update(notice_version=offer["version"], notice_message=offer["message"])
    if x_app_version in policy["required_versions"] and _version_tuple(policy["target_version"]) > _version_tuple(policy["minimum_version"]):
        policy["minimum_version"] = policy["target_version"]
    return {key: policy[key] for key in ("latest_version","minimum_version","notice_version","notice_message","download_url","message")}


@app.get("/api/android-download")
def android_download_handoff(v: str | None = Query(default=None, max_length=32)):
    # Aggregate redirect requests only, not completed downloads.
    try:
        record_event("apk_download_requested", path="/downloads", source="web",
                     metadata={"requested_version": v if v and re.fullmatch(r"\d+\.\d+\.\d+", v) else "unknown"})
    except Exception:
        pass
    live = _website_release()
    return RedirectResponse(WEBSITE_ANDROID_INSTALL_APK if live and live.get("migration") else WEBSITE_ANDROID_APK, status_code=307,
                            headers={"Cache-Control": "no-store"})


@app.get("/api/admin/android-version")
def read_android_minimum(x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    return _get_mobile_version_policy()


@app.post("/api/admin/android-version")
def set_android_minimum(payload: AndroidMinimum, x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    release = _release_version_policy()
    version = payload.minimum_version
    if version and not (_version_tuple(release["minimum_version"]) <= _version_tuple(version) <= _version_tuple(release["latest_version"])):
        raise HTTPException(status_code=400, detail="Choose a version between the release minimum and the latest release.")
    targets = payload.required_versions
    if targets is not None:
        if any(not re.fullmatch(r"(0|[1-9][0-9]{0,5})(\.(0|[1-9][0-9]{0,5})){2}", v) for v in targets):
            raise HTTPException(status_code=400, detail="Enter installed versions in x.y.z format, separated by commas.")
        targets = sorted(set(targets), key=_version_tuple)
    pinned = None
    if version or targets:
        published = _verified_download_version()
        if any(_version_tuple(v) >= _version_tuple(published) for v in targets or []):
            raise HTTPException(status_code=400, detail="Target only installed versions older than the verified website APK.")
        if version and _version_tuple(version) > _version_tuple(published):
            raise HTTPException(status_code=400, detail="That APK is not available on the website yet.")
        if targets:
            pinned = published
    init_analytics_db()
    connection = analytics_connect()
    try:
        _ensure_maintenance_schema_once(connection)
        with connection.cursor() if ANALYTICS_DATABASE_URL else _sqlite_cursor(connection) as cursor:
            marker = "%s" if ANALYTICS_DATABASE_URL else "?"
            if targets is not None:
                cursor.execute(f"UPDATE maintenance_settings SET android_targets = {marker}, android_target_version = {marker} WHERE id = 1", (",".join(targets), pinned))
            cursor.execute(f"UPDATE maintenance_settings SET android_minimum = {marker} WHERE id = 1", (version,))
        connection.commit()
    finally:
        connection.close()
    refresh_maintenance_cache()
    return _get_mobile_version_policy()


class AndroidNotice(BaseModel):
    version: str | None = Field(..., pattern=r"^\d+\.\d+\.\d+$")
    message: str | None = Field(default=None, max_length=300)

@app.post("/api/admin/android-notice")
def set_android_notice(payload: AndroidNotice, x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    if payload.version and payload.version != _verified_download_version():
        raise HTTPException(status_code=409, detail="Release changed. Refresh the dashboard before sending.")
    message = (payload.message or "A new Noida Bus Tracker update is available.").strip()[:300] if payload.version else None
    init_analytics_db()
    connection = analytics_connect()
    try:
        _ensure_maintenance_schema_once(connection)
        with connection.cursor() if ANALYTICS_DATABASE_URL else _sqlite_cursor(connection) as cursor:
            marker = "%s" if ANALYTICS_DATABASE_URL else "?"
            cursor.execute(f"UPDATE maintenance_settings SET android_notice_version = {marker}, android_notice_message = {marker} WHERE id = 1", (payload.version,message))
        connection.commit()
    finally:
        connection.close()
    refresh_maintenance_cache()
    return _get_mobile_version_policy()



LEGACY_NOTICE_CONTENTS_URL = "https://api.github.com/repos/Aryan1684/noida-bus-tracker/contents/mobile/app_version.json"

def _write_legacy_notice(version, message):
    """Only update the old client's optional notice, never the APK or minimum."""
    token = os.getenv("LEGACY_NOTICE_GITHUB_TOKEN", "").strip()
    if not token:
        raise HTTPException(status_code=503, detail="Legacy notices require LEGACY_NOTICE_GITHUB_TOKEN on the backend.")
    if version and version != _verified_download_version():
        raise HTTPException(status_code=409, detail="Release changed. Refresh before sending.")
    headers = {"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json",
               "X-GitHub-Api-Version": "2022-11-28"}
    try:
        response = requests.get(LEGACY_NOTICE_CONTENTS_URL, params={"ref": "main"},
                                headers=headers, timeout=8, allow_redirects=False)
        if response.status_code != 200:
            raise ValueError("Unable to read manifest")
        data = response.json()
        manifest = json.loads(base64.b64decode(data["content"]))
        if not isinstance(manifest, dict) or not isinstance(data["sha"], str):
            raise ValueError("Invalid manifest")
        if version:
            live = _website_release(force=True)
            if not live or (manifest.get("published_version"), manifest.get("published_sha256"), manifest.get("published_bytes")) != (version, live["sha256"], live["bytes"]) or live["version"] != version:
                raise HTTPException(status_code=409, detail="APK changed or is not synchronized. No legacy notice sent.")
        manifest["latest_version"] = version or "0.0.0"
        manifest["message"] = (message or "A new Noida Bus Tracker update is available.").strip()[:300] if version else "Automatic optional notices disabled; use the admin-controlled update policy."
        content = base64.b64encode((json.dumps(manifest, indent=2) + "\n").encode()).decode()
        response = requests.put(LEGACY_NOTICE_CONTENTS_URL, headers=headers, timeout=12, allow_redirects=False,
                                json={"message": "Admin: set legacy Android optional notice" if version else "Admin: withdraw legacy Android optional notice",
                                      "content": content, "sha": data["sha"], "branch": "main"})
        if response.status_code == 409:
            raise HTTPException(status_code=409, detail="Manifest changed. Refresh before retrying.")
        if response.status_code != 200:
            raise ValueError("Unable to write manifest")
    except (requests.RequestException, ValueError, TypeError, KeyError):
        raise HTTPException(status_code=503, detail="GitHub manifest update could not be confirmed. Check repository permissions and refresh the dashboard.")
    with _mobile_version_policy_lock:
        _mobile_version_policy_cache["legacy_notice_version"] = version

@app.post("/api/admin/android-legacy-notice")
def set_android_legacy_notice(payload: AndroidNotice, x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    _write_legacy_notice(payload.version, payload.message)
    policy = _get_mobile_version_policy()
    policy["legacy_notice_version"] = payload.version
    return policy


@app.get("/api/admin/maintenance")
def admin_maintenance_status(x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    return get_cached_maintenance_settings(raw=True)


@app.post("/api/admin/maintenance")
def admin_update_maintenance(payload: MaintenanceUpdate, x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    return write_maintenance_settings(payload.enabled, payload.message, payload.duration_minutes)

class NightSleepUpdate(BaseModel):
    enabled: bool | None = None
    start: str | None = Field(None, pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
    end: str | None = Field(None, pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
    lines: list[str] | None = Field(None, min_length=1, max_length=30)
    action: str | None = Field(None, pattern=r"^(wake|auto)$")


@app.get("/api/admin/night-sleep")
def admin_night_sleep(x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    cfg = night_sleep.config(get_cached_maintenance_settings(raw=True).get("night_sleep_config"))
    return {"config": cfg, **night_sleep.effective(cfg), "backend_optimization": optimization_status(night=_night_optimization_active())}


@app.post("/api/admin/night-sleep")
def update_night_sleep(payload: NightSleepUpdate, x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    init_analytics_db()
    connection = analytics_connect()
    try:
        _ensure_maintenance_schema_once(connection)
        marker = "%s" if ANALYTICS_DATABASE_URL else "?"
        with connection.cursor() if ANALYTICS_DATABASE_URL else _sqlite_cursor(connection) as cursor:
            cursor.execute("SELECT night_sleep_config FROM maintenance_settings WHERE id=1" + (" FOR UPDATE" if ANALYTICS_DATABASE_URL else ""))
            row = cursor.fetchone()
            cfg = night_sleep.config(json.loads(row[0]) if row and row[0] else None)
            for key in ("enabled", "start", "end", "lines"):
                value = getattr(payload, key)
                if value is not None:
                    cfg[key] = value
            cfg["lines"] = [line.strip()[:200] for line in cfg["lines"] if line.strip()]
            if not cfg["lines"] or cfg["start"] == cfg["end"]:
                raise HTTPException(status_code=422, detail="Enter different times and at least one message")
            if payload.action == "wake":
                window = night_sleep.effective(cfg)
                cfg["wake_until"] = window["end_at"] if window["in_window"] else 0
            elif payload.action == "auto":
                cfg["wake_until"] = 0
            cursor.execute(f"UPDATE maintenance_settings SET night_sleep_config={marker} WHERE id=1", (json.dumps(cfg),))
        connection.commit()
    finally:
        connection.close()
    refresh_maintenance_cache()
    return {"config": cfg, **night_sleep.effective(cfg), "backend_optimization": optimization_status(night=_night_optimization_active())}


# Shared seasonal config; independent of sleep and app version rules.
_season_cache = None
_season_cache_at = 0.0
_season_lock = threading.Lock()

def _read_season_experience(force=False):
    global _season_cache, _season_cache_at
    with _season_lock:
        if not force and _season_cache is not None and time.monotonic()-_season_cache_at < 60:
            return _season_cache
        try:
            init_analytics_db()
            connection = analytics_connect()
            try:
                _ensure_maintenance_schema_once(connection)
                with connection.cursor() if ANALYTICS_DATABASE_URL else _sqlite_cursor(connection) as cursor:
                    cursor.execute("SELECT seasonal_events FROM maintenance_settings WHERE id=1")
                    row = cursor.fetchone()
                result = seasonal_config.schedule(json.loads(row[0]) if row and row[0] is not None else None)
            finally:
                connection.close()
            _season_cache, _season_cache_at = result, time.monotonic()
            return result
        except Exception:
            if not force and _season_cache is not None:
                return _season_cache
            raise HTTPException(status_code=503, detail="Seasonal configuration temporarily unavailable")

@app.get("/api/app-experience")
def public_app_experience(response: Response, client: str = "", user_agent: str = Header("")):
    response.headers["Cache-Control"] = "no-store"
    response.headers["Vary"] = "User-Agent"
    schedule = seasonal_config.public_schedule(_read_season_experience())
    # Older APKs share an unversioned Dart feed. Keep configured clients separate.
    if client == "" and isinstance(user_agent, str) and user_agent.lower().startswith("dart/"):
        card = {
            "id": "android-legacy-update", "kind": "announcement", "enabled": True,
            "title": "Update available",
            "body": "Tap here, then select Download Android APK.",
            "path": "about.html",
        }
        schedule = {**schedule, "slots": [card, *schedule["slots"]]}
    return schedule

@app.get("/api/admin/seasonal-theme")
def admin_seasonal_theme(x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    return seasonal_config.admin_schedule(_read_season_experience(force=True))

class SeasonalEventsUpdate(BaseModel):
    enabled: bool = Field(strict=True)
    events: list[dict] = Field(max_length=30)

@app.post("/api/admin/seasonal-theme")
def save_seasonal_theme(payload: SeasonalEventsUpdate, x_admin_token: str | None = Header(default=None)):
    global _season_cache, _season_cache_at
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    try:
        result = seasonal_config.schedule({"enabled": payload.enabled, "events": payload.events})
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    with _season_lock:
        init_analytics_db()
        connection = analytics_connect()
        try:
            _ensure_maintenance_schema_once(connection)
            marker = "%s" if ANALYTICS_DATABASE_URL else "?"
            with connection.cursor() if ANALYTICS_DATABASE_URL else _sqlite_cursor(connection) as cursor:
                cursor.execute(f"UPDATE maintenance_settings SET seasonal_events={marker} WHERE id=1", (json.dumps(result,ensure_ascii=False),))
            connection.commit()
        finally:
            connection.close()
        _season_cache, _season_cache_at = result, time.monotonic()
    return seasonal_config.admin_schedule(result)

@app.get("/api/livez")
async def api_livez():
    # Expose only the effective public capacity, never credentials or internal URLs.
    return JSONResponse({"status": "ok"}, headers={
        "Cache-Control": "no-store",
        "X-Tracker-Fleet-Limit": str(traffic_gate.limits["fleet"]) if traffic_gate.enabled else "disabled",
        "X-Tracker-Role": BACKEND_ROLE,
    })


def _health_details():
    snapshot = get_direct_snapshot_status()
    stale_after = max(120, int(os.getenv("GPS_REFRESH_INTERVAL_SECONDS", "60")) * 2)
    data_healthy = (
        snapshot["state"] == "available"
        and snapshot["snapshot_age_seconds"] is not None
        and snapshot["snapshot_age_seconds"] <= stale_after
    )
    collector_healthy = collector_running()
    migration = migration_status()
    storage = database_health()
    storage_ready = (not DATABASE_CONFIG["cutover"] or migration["state"] == "ready") and all(v["state"] == "connected" for v in storage.values() if v["provider"] != "sqlite")
    return {
        "status": "ok" if data_healthy and collector_healthy and storage_ready else "degraded",
        "data_source": "MARGDARSHI",
        "snapshot_state": snapshot["state"],
        "snapshot_age_seconds": snapshot["snapshot_age_seconds"],
        "bus_count": snapshot["bus_count"],
        "last_feed_check_at": snapshot["last_feed_check_at"],
        "max_snapshot_age_seconds": snapshot["max_age_seconds"],
        "stale_after_seconds": stale_after,
        "database_configured": bool(ANALYTICS_DATABASE_URL and DATABASE_CONFIG["ml"]),
        "analytics_database_configured": bool(ANALYTICS_DATABASE_URL),
        "ml_database_configured": bool(DATABASE_CONFIG["ml"]),
        "ml_database_cutover": DATABASE_CONFIG["cutover"],
        "ml_migration_state": migration["state"],
        "database_health": storage,
        "feedback_configured": bool(WEB3FORMS_FEEDBACK_KEY) or feedback_email.configured(),
        "feedback_email_fallback_configured": feedback_email.configured(),
        "reports_configured": bool(WEB3FORMS_REPORT_KEY),
        "admin_configured": bool(os.getenv("ADMIN_TOKEN_HASH") or os.getenv("ADMIN_TOKEN")),
        "live_gps_collector_running": collector_healthy,
    }


@app.get("/api/map-config")
def map_config():
    return JSONResponse(browser_config(), headers={"Cache-Control": "no-store"})


@app.get("/api/health")
async def api_health(fix_status: bool = False):
    details = _health_details()
    result = {key: details[key] for key in ("status", "snapshot_age_seconds", "bus_count")}
    if fix_status and BACKEND_ROLE == "processing":
        result["gps_monitor"] = collector_running()
    return result


@app.get("/api/admin/backend-status")
@app.get("/api/admin/processing-status")
def admin_backend_status(x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    return JSONResponse({"role": BACKEND_ROLE, "rss_bytes": process_rss_bytes(),
                         "fleet_cache_stats": dict(fleet_redis.stats),
                         "local_collector_running": collector_running(),
                         "offload_admin_reports": BACKEND_ROLE == "api" and offload_reports()},
                        headers={"Cache-Control": "no-store"})


@app.get("/api/admin/health")
def admin_health(x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    return _health_details()


@app.post("/api/feedback")
def submit_feedback(payload: FeedbackSubmission):
    # Compatibility for already-published Android clients.
    return _deliver_feedback(payload)


@app.post("/api/feedback/v2")
def submit_contact_feedback(payload: ContactFeedbackSubmission, idempotency_key: str | None = Header(default=None)):
    if payload.rating not in {"1","2","3","4","5"} or payload.feedback_type not in {"general","feature","bus-data","location","performance","design","bug","other"}:
        raise HTTPException(status_code=422, detail="Choose a valid rating and category")
    if not payload.message.strip():
        raise HTTPException(422, "Please provide a message")
    return shared_state.submit_once(idempotency_key if isinstance(idempotency_key, str) else payload.idempotency_key,
                                    payload, lambda: _deliver_feedback(payload, str(payload.email)))


def _deliver_feedback(payload: FeedbackSubmission, email=None):
    message = payload.message.strip()
    if not message or not payload.feedback_type.strip() or not payload.rating.strip():
        raise HTTPException(status_code=422, detail="Please provide a rating, category and message")
    reference = feedback_receipts.new_reference()
    # Email is the sole submission channel. Persist only a status receipt,
    # and only after an email provider confirms acceptance.
    try:
        submit_web3forms(WEB3FORMS_FEEDBACK_KEY, {
            "subject": "Noida Bus Tracker - Feedback",
            "reference": reference,
            "from_name": "Noida Bus Tracker",
            "rating": payload.rating,
            "feedback_type": payload.feedback_type,
            "message": message,
            "time": payload.time or "",
            **({"email":email} if email else {})
        }, timeout=4 if feedback_email.configured() else 10)
    except HTTPException:
        args = (reference, payload.rating, payload.feedback_type, message, payload.time)
        delivered = feedback_email.send_admin_feedback(*args, reply_to=email) if email else feedback_email.send_admin_feedback(*args)
        if not delivered:
            raise HTTPException(status_code=503, detail="Feedback email service temporarily unavailable. Your feedback was not confirmed.")
    result = {"success": True}
    try:
        if feedback_receipts.save_received(reference):
            result["reference"] = reference
    except Exception as error:
        print("Feedback receipt storage unavailable: " + type(error).__name__, flush=True)
    if email:
        try:
            result["acknowledgement"] = feedback_email.send_acknowledgement(email, reference, "reference" in result)
        except Exception as error:
            print("Feedback acknowledgement unavailable: " + type(error).__name__, flush=True)
            result["acknowledgement"] = "unavailable"
    return result


def _feedback_reference(reference):
    if not re.fullmatch(r"[a-f0-9]{32}", reference):
        raise HTTPException(status_code=404, detail="Reference not found")
    return reference


@app.get("/api/feedback-status")
def feedback_status(reference: str = Query(max_length=32)):
    _feedback_reference(reference)
    try:
        result = feedback_receipts.get_receipt(reference)
    except Exception:
        raise HTTPException(status_code=503, detail="Feedback tracking temporarily unavailable")
    if result is None:
        raise HTTPException(status_code=404, detail="Reference not found")
    return JSONResponse(result, headers={"Cache-Control":"no-store"})


class FeedbackStatusUpdate(BaseModel):
    reference: str = Field(max_length=32)
    status: str = Field(max_length=24)
    rejection_reason: str | None = Field(default=None, max_length=500)


@app.post("/api/admin/feedback-status")
def admin_feedback_status(payload: FeedbackStatusUpdate, x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    _feedback_reference(payload.reference)
    try:
        reason = feedback_receipts.validate_status(payload.status, payload.rejection_reason)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error))
    try:
        result = feedback_receipts.update_receipt(payload.reference, payload.status, reason)
    except Exception:
        raise HTTPException(status_code=503, detail="Feedback tracking temporarily unavailable")
    if result is None:
        raise HTTPException(status_code=404, detail="Reference not found")
    return result


@app.post("/api/report")
def submit_report(payload: ReportSubmission):
    if not payload.bus_id.strip() or not payload.report_type.strip():
        raise HTTPException(status_code=422, detail="Bus ID and issue are required")
    if payload.consent.strip().lower() not in {"accepted", "yes", "true"}:
        raise HTTPException(status_code=422, detail="Report consent is required")
    report = {
        "subject": "Noida Bus Tracker - Bus Report",
        "from_name": "Noida Bus Tracker",
        "bus_id": payload.bus_id.strip(),
        "report_type": payload.report_type.strip(),
        "value": payload.value or "",
        "note": payload.note or "",
        "consent": payload.consent,
        "time": payload.time or ""
    }
    try:
        return submit_web3forms(WEB3FORMS_REPORT_KEY, report,
                               timeout=4 if feedback_email.configured() else 10)
    except HTTPException:
        # Anonymous reports use the same configured admin recipient as feedback.
        # Do not send a user acknowledgement or create a tracking receipt.
        if feedback_email.send_admin_report(report["bus_id"], report["report_type"],
                                            report["value"], report["note"], report["time"]):
            return {"success": True}
        raise HTTPException(status_code=503, detail="Bus report email service temporarily unavailable. Report submission was not confirmed.")


class AnalyticsEvent(BaseModel):
    event_name: str = Field(max_length=80)
    path: str | None = Field(default=None, max_length=500)
    session_id: str | None = Field(default=None, max_length=100)
    visitor_id: str | None = Field(default=None, max_length=100)
    source: str | None = Field(default="web", max_length=30)
    device_type: str | None = Field(default=None, max_length=30)
    browser: str | None = Field(default=None, max_length=50)
    os: str | None = Field(default=None, max_length=50)
    language: str | None = Field(default=None, max_length=20)
    referrer: str | None = Field(default=None, max_length=300)
    screen_width: int | None = None
    screen_height: int | None = None
    app_version: str | None = Field(default=None, max_length=40)
    metadata: dict | None = None


class AnalyticsLocation(BaseModel):
    latitude: float
    longitude: float
    path: str | None = None
    session_id: str | None = None
    visitor_id: str | None = None
    source: str | None = "web"


@app.post("/api/analytics/event")
def analytics_event(payload: AnalyticsEvent):
    if payload.event_name in {"location_demand", "search_area_demand"}:
        raise HTTPException(status_code=400, detail="Use the dedicated area endpoint")
    accepted = record_event(
        payload.event_name,
        path=payload.path,
        session_id=payload.session_id,
        visitor_id=payload.visitor_id,
        source=payload.source or "web",
        device_type=payload.device_type,
        browser=payload.browser,
        os_name=payload.os,
        language=payload.language,
        referrer=payload.referrer,
        screen_width=payload.screen_width,
        screen_height=payload.screen_height,
        app_version=payload.app_version,
        metadata=payload.metadata,
    )
    return {"success": accepted}


@app.post("/api/analytics/location")
def analytics_location(payload: AnalyticsLocation):
    if not (-90 <= payload.latitude <= 90 and -180 <= payload.longitude <= 180):
        raise HTTPException(status_code=400, detail="Invalid coordinates")

    return {
        "success": record_consented_location(
            payload.latitude,
            payload.longitude,
            path=payload.path,
            session_id=payload.session_id,
            visitor_id=payload.visitor_id,
            source=payload.source or "web",
        )
    }


class DemandLocation(BaseModel):
    latitude: float
    longitude: float
    visitor_id: str = Field(min_length=1, max_length=100)
    source: str = Field(max_length=30)
    consent: bool = False


@app.post("/api/analytics/location-demand")
def analytics_location_demand(payload: DemandLocation):
    if not payload.consent or payload.source not in {"web", "android", "installed_app", "ios"}:
        raise HTTPException(status_code=400, detail="Explicit area analytics consent required")
    if not (-90 <= payload.latitude <= 90 and -180 <= payload.longitude <= 180):
        raise HTTPException(status_code=400, detail="Invalid coordinates")
    return {"success": record_location_demand(payload.latitude, payload.longitude,
        visitor_id=payload.visitor_id, source=payload.source)}


class SearchArea(BaseModel):
    latitude: float
    longitude: float
    source: str = Field(max_length=30)


@app.post("/api/analytics/search-area")
def analytics_search_area(payload: SearchArea):
    if payload.source not in {"web", "android", "installed_app", "ios"} or not (-90 <= payload.latitude <= 90 and -180 <= payload.longitude <= 180):
        raise HTTPException(status_code=400, detail="Invalid search area")
    return {"success": record_search_area(payload.latitude, payload.longitude, source=payload.source)}


@app.get("/api/admin/analytics")
def admin_analytics(
    period: str | None = Query(default=None, max_length=5),
    days: int | None = Query(default=None, ge=1, le=365),
    x_admin_token: str | None = Header(default=None),
):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")

    hour_windows = {"12h": 12, "24h": 24, "36h": 36, "48h": 48}
    day_windows = {"7d": 7, "15d": 15, "30d": 30, "180d": 180, "365d": 365}

    if period in hour_windows:
        return get_analytics_dashboard(hours=hour_windows[period])
    if period in day_windows:
        return get_analytics_dashboard(days=day_windows[period])
    if period is not None:
        raise HTTPException(
            status_code=400,
            detail="Unsupported reporting window. Use 12h, 24h, 36h, 48h, 7d, 15d, 30d, 180d or 365d.",
        )

    return get_analytics_dashboard(days=days or 30)



@app.get("/api/admin/mobile-analytics")
def admin_mobile_analytics(
    period: str | None = Query(default=None, max_length=5),
    x_admin_token: str | None = Header(default=None),
):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")

    hour_windows = {"12h": 12, "24h": 24, "36h": 36, "48h": 48}
    day_windows = {"7d": 7, "15d": 15, "30d": 30, "180d": 180, "365d": 365}

    if period in hour_windows:
        return get_mobile_analytics_dashboard(hours=hour_windows[period])
    if period in day_windows:
        return get_mobile_analytics_dashboard(days=day_windows[period])
    if period is not None:
        raise HTTPException(
            status_code=400,
            detail="Unsupported reporting window. Use 12h, 24h, 36h, 48h, 7d, 15d, 30d, 180d or 365d.",
        )
    return get_mobile_analytics_dashboard(days=30)


@app.get("/api/admin/fleet")
def admin_fleet(
    x_admin_token: str | None = Header(default=None),
):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")

    buses = get_processed_buses()

    total = len(buses)
    live = sum(1 for bus in buses if bus.get("vehicle_status") == "live")
    stationary = sum(1 for bus in buses if bus.get("vehicle_status") == "stationary")
    moving = sum(
        1 for bus in buses
        if bus.get("vehicle_status") == "live" and (float(bus.get("speed") or 0) > 3)
    )
    no_signal = sum(1 for bus in buses if bus.get("vehicle_status") == "no_signal")
    anomalies = sum(1 for bus in buses if bus.get("gps_anomaly"))
    predictions = sum(1 for bus in buses if bus.get("prediction_available"))
    corrected = sum(1 for bus in buses if bus.get("prediction_applied"))

    confidence_counts = {
        "high": sum(1 for bus in buses if bus.get("position_confidence") == "high"),
        "medium": sum(1 for bus in buses if bus.get("position_confidence") == "medium"),
        "low": sum(1 for bus in buses if bus.get("position_confidence") == "low"),
    }
    prediction_confidences = []
    for bus in buses:
        if not bus.get("prediction_available"):
            continue
        try:
            confidence = float(bus.get("prediction_confidence"))
        except (TypeError, ValueError):
            continue
        if math.isfinite(confidence) and 0 <= confidence <= 1:
            prediction_confidences.append(confidence)
    average_prediction_confidence = (
        round(sum(prediction_confidences) / len(prediction_confidences), 3)
        if prediction_confidences else None
    )

    return {
        "total": total,
        "live": live,
        "stationary": stationary,
        "moving": moving,
        "no_signal": no_signal,
        "gps_anomalies": anomalies,
        "predictions_available": predictions,
        "predictions_applied": corrected,
        "average_prediction_confidence": average_prediction_confidence,
        "position_confidence_counts": confidence_counts,
        "buses": buses,
        "live_gps_collector_running": collector_running(),
        "prediction_history_minutes": ROUTE_PREDICTION_MINUTES,
        "short_forecast_history_minutes": FORECAST_INPUT_HISTORY_MINUTES,
        "public_speed_history_minutes": LIVE_HISTORY_MINUTES,
        "forecast_training_history_minutes": FORECAST_TRAINING_HISTORY_MINUTES,
        "gps_storage_history_minutes": GPS_HISTORY_MINUTES,
    }


@app.get("/api/admin/forecast-model")
def admin_forecast_model(x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    return forecast_model_status()


@app.get("/api/admin/forecast-model/progress")
def admin_training_progress(x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    return training_progress()


@app.post("/api/admin/forecast-model/train")
def admin_train_forecast_model(x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    if _night_optimization_active():
        raise HTTPException(status_code=409, detail="ML training is paused during night optimization. Wake the tracker to train manually.")
    from services.prediction_collector import external_training
    if external_training():
        raise HTTPException(status_code=409, detail="Training runs on the dedicated forecast worker.")
    return train_forecast_model(force=True)


@app.get("/api/admin/database-migration")
def admin_database_migration(x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    return migration_status()


@app.get("/api/admin/ingestion")
def admin_ingestion(
    x_admin_token: str | None = Header(default=None),
):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")

    return get_ingestion_stats()

@app.get("/api/admin/traffic")
def admin_traffic(x_admin_token: str | None = Header(default=None)):
    if not (verify_admin_token(x_admin_token) or verify_monitor_token(x_admin_token)):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    return {"admission": traffic_gate.stats(), "fleet_cache": fleet_cache.stats(),
            "latency_5m": runtime_metrics.latency()}


@app.get("/api/admin/traffic/history")
def admin_traffic_history(window: str = Query("24h", pattern="^(24h|7d|30d)$"), x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Invalid admin token")
    return traffic_history.read(window)


def get_processed_buses():
    # Only share a successful, currently available fleet; never cache an outage.
    # Callers must treat the shared result (including nested history) as read-only.
    snapshot = get_direct_snapshot_status()
    if (snapshot["state"] != "available" or snapshot.get("last_feed_check_at") is None
            or snapshot.get("bus_count") is None):
        return _assemble_processed_buses()
    key = (snapshot["last_feed_check_at"], snapshot["bus_count"])
    return fleet_cache.get(key, _assemble_processed_buses)


def _assemble_processed_buses():
    # The background collector owns upstream fetching and database work.
    # Public requests must not block on a database outage or concurrent refresh.
    snapshot = get_direct_snapshot_status()
    if snapshot["state"] == "empty":
        return []
    direct = get_cached_direct_live_buses()
    if direct:
        processed_by_id = {
            bus["bus_id"]: bus for bus in get_noida_electric_buses()
            if is_local_electric_bus(bus) and bus.get("bus_id")
        }
        result = []
        raw_by_id = {raw["bus_id"]:raw for raw in direct if raw.get("bus_id")}
        for raw in direct:
            if not is_local_electric_bus(raw):
                continue
            processed = processed_by_id.get(raw["bus_id"])
            # Enrichment must refer to the same GPS fix, never replace newer live coordinates.
            if (processed and not raw.get("snapshot_stale")
                and processed.get("timestamp") == raw.get("timestamp")
                and processed.get("latitude") == raw.get("latitude")
                and processed.get("longitude") == raw.get("longitude")):
                bus = {**raw, **processed}
                for key in ("bus_id", "depot_name", "fuel_type", "latitude", "longitude",
                            "timestamp", "source_timestamp", "gps_fix_time", "speed", "speed_valid", "gps_age_seconds", "snapshot_age_seconds",
                            "snapshot_stale", "is_stale"):
                    if key in raw:
                        bus[key] = raw[key]
                bus["data_stale"] = bool(raw.get("data_stale") or raw.get("is_stale") or processed.get("data_stale"))
                bus["enrichment_status"] = processed.get("enrichment_status", "unavailable")
                if bus["data_stale"]:
                    bus["forecast_3m"] = None
                    bus["forecast_3m_available"] = False
                    bus["prediction_applied"] = False
                result.append(bus)
            else:
                bus = {**raw, "enrichment_status": "unavailable" if raw.get("snapshot_stale") else "pending"}
                retain_route_estimate(bus, processed, time.time())
                result.append(bus)
        histories = get_direct_bus_histories([bus["bus_id"] for bus in result])
        now = time.time()
        from services.gps_timestamp import parse_gps_timestamp
        for bus in result:
            points = {point["time"]: point for point in histories.get(bus["bus_id"], [])}
            # The current upstream packet is itself a genuine fix, even if RAM history
            # is still hydrating. Never substitute request time for its GPS timestamp.
            fix_time = parse_gps_timestamp(bus.get("gps_fix_time") or bus.get("source_timestamp") or bus.get("timestamp"), now)
            speed = _finite_bus_number(bus.get("speed"))
            lat = _finite_bus_number(bus.get("latitude"))
            lon = _finite_bus_number(bus.get("longitude"))
            if (fix_time is not None and now - LIVE_HISTORY_SECONDS <= fix_time <= now + 120
                and bus.get("speed_valid") is True and bus.get("vehicle_status") != "no_signal"
                and speed is not None and 0 <= speed <= 120
                and lat is not None and lon is not None and -90 <= lat <= 90 and -180 <= lon <= 180):
                points[fix_time] = {"time": fix_time, "speed": speed, "latitude": lat, "longitude": lon}
            bus["gps_fix_time"] = fix_time
            # A location label is independent of route/ML enrichment, including
            # matched processed rows and last-known fixes.
            place_label = str(bus.get("nearby_place") or "").strip()
            if (not place_label or place_label.lower() in {"unknown", "gps location", "last known location",
                    "nearby location being resolved", "nearby location is being resolved"}):
                if lat is not None and lon is not None and -90 <= lat <= 90 and -180 <= lon <= 180:
                    place = _nearest_landmark_label(lat, lon)
                    bus["nearby_place"] = place["label"]
                    bus["nearby_place_source"] = place["source"]
                    bus["nearby_landmark"] = place.get("landmark")
            # Raw publication owns the synchronized forecast. Never reuse an
            # estimate anchored to an older fix while enrichment catches up.
            raw = raw_by_id.get(bus["bus_id"], {})
            forecast = raw.get("forecast_3m")
            if (bus.get("data_stale") or bus.get("is_stale") or bus.get("snapshot_stale")
                or fix_time is None or not 0 <= now-fix_time <= 120
                or not forecast_matches_fix(forecast,bus,fix_time)):
                forecast = None
            bus["forecast_3m"] = forecast
            bus["forecast_3m_available"] = forecast is not None
            bus["forecast_sync_status"] = "synchronized" if forecast else "unavailable"
            previous = raw.get("previous_forecast_3m")
            bus.pop("previous_forecast_3m", None)
            if (forecast is None and isinstance(previous, dict) and fix_time is not None
                    and not (bus.get("data_stale") or bus.get("is_stale") or bus.get("snapshot_stale"))
                    and 0 <= now-fix_time <= 120):
                origin = _finite_bus_number(previous.get("origin_fix_time"))
                if origin is not None and origin <= fix_time and 0 <= now-origin <= 120:
                    bus["previous_forecast_3m"] = previous
            bus["history_server_time"] = now
            bus["speed_history"] = [{k: point[k] for k in ("time", "speed", "latitude", "longitude")} for _, point in sorted(points.items()) if now-LIVE_HISTORY_SECONDS <= point["time"] <= now+120]
            bus["history_window_minutes"] = LIVE_HISTORY_MINUTES
            bus["history_points_used"] = len(bus["speed_history"])
        return result

    raise HTTPException(
        status_code=503,
        detail={
            "code": snapshot["state"],
            "message": "Live bus data is temporarily unavailable. Please retry shortly.",
            "snapshot_age_seconds": snapshot["snapshot_age_seconds"],
        },
        headers={"Retry-After": "5"},
    )


def _fleet_endpoint(build):
    """Encode JSON-native GPS histories once, in the sync endpoint thread."""
    @wraps(build)
    def endpoint(*args, **kwargs):
        payload = build(*args, **kwargs)
        if not isinstance(payload, dict):
            return payload
        try:
            return JSONResponse(payload, headers={"X-Tracker-Stop-Format": "5"})
        except TypeError:
            # Preserve FastAPI's normal conversion of datetime and other rich values.
            return payload
    return endpoint


def get_buses():
    # The existing packaged Fleet Map understands this envelope. Keep this
    # inside the endpoint so CORS applies to the cross-origin WebView fetch.
    sleep = get_cached_maintenance_settings()
    if sleep.get("enabled") and sleep.get("kind") == "sleep":
        return JSONResponse(status_code=503, content={
            "maintenance": True, "kind": "sleep",
            "message": "Fleet Map is taking a nightly nap. Nearby Buses is still available in the Android app.",
            "expires_at": sleep.get("expires_at"),
        }, headers={"Cache-Control": "no-store", "Retry-After": "30"})
    now = time.time()
    visible = [bus for bus in get_processed_buses() if public_bus_visible(bus, now)]
    parking = sector90_parking(visible, now)
    buses = [with_stop_distance(with_approach_eta(public_stop(bus, now, parking), now)) for bus in visible]

    return {
        "count": len(buses),
        "feed_state": get_direct_snapshot_status()["state"],
        "enrichment_pending": any(bus.get("enrichment_status") == "pending" for bus in buses),
        "buses": buses
    }


def _finite_bus_number(value):
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def _recent_bus_history(bus, stored_history, window_seconds=LIVE_HISTORY_SECONDS):
    age_seconds = _finite_bus_number(bus.get("gps_age_seconds"))
    sample_time = time.time()
    try:
        latitude = float(bus.get("latitude"))
        longitude = float(bus.get("longitude"))
        speed = max(0.0, float(bus.get("speed") or 0.0))
    except (TypeError, ValueError):
        return [], sample_time

    history = []
    for point in stored_history or []:
        try:
            point_time = float(point["time"])
            point_lat = float(point["latitude"])
            point_lon = float(point["longitude"])
            point_speed = float(point["speed"])
        except (TypeError, ValueError, KeyError):
            continue
        if (sample_time - window_seconds <= point_time <= sample_time + 120
            and -90 <= point_lat <= 90 and -180 <= point_lon <= 180 and 0 <= point_speed <= 120):
            history.append({"time": point_time, "latitude": point_lat, "longitude": point_lon, "speed": point_speed})
    return sorted(history, key=lambda point: point["time"]), sample_time


def _set_eta_estimate(bus, history):
    bus["eta_minutes"] = None
    bus["eta_min"] = None
    bus["eta_max"] = None
    bus["eta_status"] = "unavailable"
    bus["eta_label"] = "ETA unavailable"

    age_seconds = _finite_bus_number(bus.get("gps_age_seconds"))
    if (
        age_seconds is None
        or age_seconds > 120
        or bus.get("data_stale")
        or bus.get("is_stale")
        or str(bus.get("vehicle_status") or "").lower() == "no_signal"
    ):
        bus["eta_label"] = "ETA unavailable · GPS update delayed"
        return

    if len(history) < 3 or history[-1]["time"] - history[0]["time"] < 60:
        bus["eta_label"] = "ETA unavailable · collecting movement history"
        return

    if str(bus.get("movement_status") or "").lower() != "moving":
        bus["eta_label"] = "ETA unavailable · bus not confirmed moving"
        return

    route_id = bus.get("route_path_id") or bus.get("route_id")
    confidence = str(bus.get("route_confidence") or "").strip().lower()
    next_stop = str(bus.get("likely_towards") or "").strip()
    if not route_id or confidence not in {"high", "medium"} or next_stop not in LANDMARKS:
        bus["eta_label"] = "ETA unavailable · next stop not confirmed"
        return

    try:
        latitude = float(bus.get("latitude"))
        longitude = float(bus.get("longitude"))
    except (TypeError, ValueError):
        bus["eta_label"] = "ETA unavailable · location missing"
        return

    stop_latitude, stop_longitude = LANDMARKS[next_stop]
    distance_km = calculate_distance(latitude, longitude, stop_latitude, stop_longitude)
    if not math.isfinite(distance_km) or distance_km < 0 or distance_km > 15:
        bus["eta_label"] = "ETA unavailable · next stop distance uncertain"
        return

    if distance_km <= 0.15:
        bus["eta_minutes"] = 0
        bus["eta_min"] = 0
        bus["eta_max"] = 1
        bus["eta_status"] = "arriving"
        bus["eta_label"] = "Arriving at " + next_stop
        bus["eta_distance_km"] = round(distance_km, 2)
        return

    current_speed = _finite_bus_number(bus.get("speed"))
    valid_speeds = []
    recent_history = history[-6:]
    for previous, current in zip(recent_history, recent_history[1:]):
        elapsed = current["time"] - previous["time"]
        if elapsed < 5:
            continue
        segment_distance = calculate_distance(
            previous["latitude"],
            previous["longitude"],
            current["latitude"],
            current["longitude"],
        )
        implied_speed = segment_distance * 3600 / elapsed
        if 3 <= implied_speed <= 85:
            valid_speeds.append(implied_speed)

    if current_speed is not None and 3 <= current_speed <= 85:
        speed_kmh = current_speed
    elif valid_speeds:
        valid_speeds.sort()
        speed_kmh = valid_speeds[len(valid_speeds) // 2]
    else:
        bus["eta_label"] = "ETA unavailable · speed not reliable"
        return

    estimated_minutes = max(1, math.ceil(distance_km * 1.2 / speed_kmh * 60))
    if estimated_minutes > 120:
        bus["eta_label"] = "ETA unavailable · travel time uncertain"
        return

    bus["eta_minutes"] = estimated_minutes
    bus["eta_min"] = max(1, math.floor(estimated_minutes * 0.8))
    bus["eta_max"] = max(estimated_minutes, math.ceil(estimated_minutes * 1.4))
    bus["eta_status"] = "estimated"
    bus["eta_label"] = "~" + str(estimated_minutes) + " min to " + next_stop
    bus["eta_distance_km"] = round(distance_km, 2)
    bus["eta_speed_kmh"] = round(speed_kmh, 1)


def _enrich_nearby_buses_with_history(buses):
    if not buses:
        return buses

    bus_ids = [str(bus.get("bus_id") or "").strip().upper() for bus in buses if bus.get("bus_id")]
    histories = get_direct_bus_histories(bus_ids)
    for bus in buses:
        bus_id = str(bus.get("bus_id") or "").strip().upper()
        from services.gps_service import _parse_timestamp
        fix_time = _parse_timestamp(bus.get("source_timestamp") or bus.get("timestamp"))
        route_history, _sample_time = _recent_bus_history(bus, [point for point in histories.get(bus_id, []) if fix_time is not None and point["time"] <= fix_time], window_seconds=ROUTE_PREDICTION_SECONDS)
        latitude = _finite_bus_number(bus.get("latitude"))
        longitude = _finite_bus_number(bus.get("longitude"))
        if fix_time is not None and (not route_history or route_history[-1]["time"] < fix_time):
            if (latitude is not None and longitude is not None and bus.get("speed_valid", True)
                    and 0 <= _sample_time - fix_time <= 120 and not bus.get("data_stale")):
                route_history.append(dict(time=fix_time, latitude=latitude, longitude=longitude,
                                          speed=bus.get("speed") or 0))
        history = [point for point in route_history if point["time"] >= _sample_time - LIVE_HISTORY_SECONDS]
        bus["history_window_minutes"] = LIVE_HISTORY_MINUTES
        bus["history_server_time"] = _sample_time
        bus["route_context_window_minutes"] = ROUTE_PREDICTION_MINUTES
        bus["route_context_points"] = len(route_history)
        bus["route_context_span_minutes"] = round((route_history[-1]["time"] - route_history[0]["time"]) / 60, 1) if len(route_history) >= 2 else 0
        bus["history_points_used"] = len(history)
        bus["history_span_minutes"] = round((history[-1]["time"] - history[0]["time"]) / 60, 1) if len(history) >= 2 else 0
        bus["speed_history"] = [
            {"time": point["time"], "speed": point["speed"], "latitude": point["latitude"], "longitude": point["longitude"]}
            for point in history
        ]

        if latitude is not None and longitude is not None:
            place = _nearest_landmark_label(latitude, longitude)
            bus["nearby_place"] = place["label"]
            bus["nearby_place_source"] = place["source"]
            bus["nearby_landmark"] = place.get("landmark")

        if route_history:
            movement = update_bus_history(bus, route_history)
            if movement:
                bus.update(movement)

        speed = _finite_bus_number(bus.get("speed"))
        status = str(bus.get("vehicle_status") or "").strip().lower()
        if status != "no_signal" and speed is not None and speed >= 3:
            bus["movement_status"] = "moving"
        elif status != "no_signal" and speed is not None and speed <= 1.5 and len(history) >= 2:
            bus["movement_status"] = "stationary"

        bus["last_passed_stop"] = bus.get("last_passed_stop") or bus.get("last_stop")
        bus["likely_next_stop"] = bus.get("likely_next_stop") or bus.get("likely_towards")
        # The direct snapshot already owns the forecast. Public assembly
        # attaches it by exact GPS fix; background enrichment handles route/ETA.
        bus.pop("forecast_3m", None)
        bus.pop("forecast_3m_available", None)
        _set_eta_estimate(bus, history)
        bus["enrichment_status"] = "complete"

    return buses


def _passenger_stop_label(latitude, longitude):
    # Prefer the route stop over unrelated nearby POIs in reverse geocoding.
    for name in ("Jagat Farm", "Parthala", "Galgotia University (R2)", "Noida International Airport (R2)"):
        distance = calculate_distance(latitude, longitude, *LANDMARKS[name])
        name = name.removesuffix(" (R2)")
        if distance <= 0.18:
            return {"label": name, "source": "route_landmark", "landmark": name,
                    "distance_km": round(distance, 2)}
    return None


def _nearest_landmark_label(latitude, longitude):
    stop = _passenger_stop_label(latitude, longitude)
    if stop:
        return stop
    candidates = []
    for name, (point_latitude, point_longitude) in LANDMARKS.items():
        distance = calculate_distance(latitude, longitude, point_latitude, point_longitude)
        candidates.append((distance, name))
    candidates.sort(key=lambda item: item[0])

    distance, name = candidates[0] if candidates else (None, None)
    is_greater_noida_west = 28.58 <= latitude <= 28.66 and 77.36 <= longitude <= 77.47
    area = "Greater Noida West" if is_greater_noida_west else "Noida / Greater Noida"

    if name and distance is not None and distance <= 2.5:
        return {"label": f"Near {name}, {area}", "source": "route_landmark", "landmark": name, "distance_km": round(distance, 2)}
    return {"label": area, "source": "area_fallback", "landmark": name, "distance_km": round(distance, 2) if distance is not None else None}


def _normalise_place_label(name, locality, latitude, longitude):
    name = " ".join(stop_text(str(name or "")).replace(",", " ").split()).strip()
    locality = " ".join(str(locality or "").replace(",", " ").split()).strip()
    fallback = _nearest_landmark_label(latitude, longitude)
    is_greater_noida_west = 28.58 <= latitude <= 28.66 and 77.36 <= longitude <= 77.47
    area = "Greater Noida West" if is_greater_noida_west else ""

    if not name or name.lower() in {"road", "residential area", "unnamed road", "unknown"}:
        return fallback["label"]
    if area and locality and area.casefold() not in locality.casefold():
        locality = locality + ", " + area
    elif area and not locality:
        locality = area
    if locality and locality.casefold() != name.casefold():
        return f"Near {name}, {locality}"
    return f"Near {name}"


def _fetch_reverse_place_label(latitude, longitude):
    if geocode_key(MAPTILER_API_KEY):
        try:
            url = f"https://api.maptiler.com/geocoding/{longitude},{latitude}.json"
            response = geocode_get(
                url,
                params={"key": MAPTILER_API_KEY, "language": "en", "limit": 1},
                headers={"Accept": "application/json"},
                timeout=4,
            )
            response.raise_for_status()
            features = response.json().get("features", [])
            if features:
                feature = features[0]
                properties = feature.get("properties", {})
                name = feature.get("text") or properties.get("name") or feature.get("place_name", "").split(",")[0]
                context_items = feature.get("context", []) or []
                locality = next((str(item.get("text") or "") for item in context_items if any(token in str(item.get("id") or "") for token in ("neighborhood", "locality", "place", "district"))), "")
                label = _normalise_place_label(name, locality, latitude, longitude)
                if label:
                    return {"label": label, "source": "reverse_geocoded", "landmark": None}
        except (requests.RequestException, ValueError, TypeError, KeyError) as error:
            print("MapTiler reverse lookup unavailable", flush=True)

    global _last_nominatim_lookup_at
    now = time.time()
    with _location_label_cache_lock:
        can_query_nominatim = now - _last_nominatim_lookup_at >= 1.0
        if can_query_nominatim:
            _last_nominatim_lookup_at = now

    if can_query_nominatim:
        try:
            response = requests.get(
                "https://nominatim.openstreetmap.org/reverse",
                params={
                    "format": "jsonv2",
                    "lat": latitude,
                    "lon": longitude,
                    "zoom": 18,
                    "addressdetails": 1,
                    "namedetails": 1,
                },
                headers={
                    "User-Agent": "NoidaBusTracker/1.0 (independent project)",
                    "Accept": "application/json",
                },
                timeout=4,
            )
            response.raise_for_status()
            data = response.json()
            address = data.get("address", {}) or {}
            name = (
                data.get("name")
                or address.get("amenity")
                or address.get("shop")
                or address.get("tourism")
                or address.get("leisure")
                or address.get("building")
            )
            if not name:
                named = data.get("namedetails", {}) or {}
                name = named.get("name:en") or named.get("name")
            locality = (
                address.get("neighbourhood")
                or address.get("suburb")
                or address.get("residential")
                or address.get("quarter")
                or address.get("city_district")
                or address.get("town")
                or address.get("city")
            )
            if not name:
                parts = [part.strip() for part in str(data.get("display_name") or "").split(",") if part.strip()]
                name = parts[0] if parts else ""
                if not locality and len(parts) > 1:
                    locality = parts[1]
            if name:
                return {
                    "label": _normalise_place_label(name, locality, latitude, longitude),
                    "source": "reverse_geocoded",
                    "landmark": None,
                }
        except (requests.RequestException, ValueError, TypeError, KeyError) as error:
            print(f"Reverse geocoding unavailable: {error}", flush=True)

    return _nearest_landmark_label(latitude, longitude)


@app.get("/api/location-label")
def get_location_label(
    lat: float = Query(...),
    lon: float = Query(...),
):
    if not (28.10 <= lat <= 28.80 and 77.20 <= lon <= 77.75):
        raise HTTPException(status_code=400, detail="Coordinates are outside the supported area")

    key = (round(lat, 4), round(lon, 4))
    now = time.time()
    with _location_label_cache_lock:
        cached = _location_label_cache.get(key)
        if cached and now - cached["cached_at"] <= LOCATION_LABEL_CACHE_SECONDS:
            return {**cached["result"], "cached": True}

    result = _passenger_stop_label(lat, lon) or _fetch_reverse_place_label(lat, lon)
    result.update({"latitude": lat, "longitude": lon})
    with _location_label_cache_lock:
        _location_label_cache[key] = {"cached_at": now, "result": result}
        if len(_location_label_cache) > LOCATION_LABEL_CACHE_LIMIT:
            oldest = sorted(_location_label_cache, key=lambda item: _location_label_cache[item]["cached_at"])
            for stale_key in oldest[:len(oldest) - LOCATION_LABEL_CACHE_LIMIT]:
                _location_label_cache.pop(stale_key, None)

    return {**result, "cached": False}


def get_nearby_buses(
    lat: float = Query(...),
    lon: float = Query(...),
    radius: float = Query(5, gt=0, le=25)
):
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise HTTPException(status_code=400, detail="Invalid coordinates")

    now = time.time()
    buses = [bus for bus in get_processed_buses() if public_bus_visible(bus, now)]
    parking = sector90_parking(buses, now)
    nearby_buses = []

    for source_bus in buses:
        try:
            bus_lat = float(source_bus.get("latitude"))
            bus_lon = float(source_bus.get("longitude"))
            if not (-90 <= bus_lat <= 90 and -180 <= bus_lon <= 180):
                continue
            distance = calculate_distance(lat, lon, bus_lat, bus_lon)
        except (TypeError, ValueError, KeyError):
            continue

        if distance <= radius:
            bus = dict(public_stop(source_bus, now, parking))
            bus["latitude"] = bus_lat
            bus["longitude"] = bus_lon
            bus["distance_km"] = round(distance, 2)
            bus["prediction_enabled"] = bool(bus.get("forecast_3m_available") or bus.get("prediction_available"))
            nearby_buses.append(with_stop_distance(with_approach_eta(bus, now)))

    nearby_buses.sort(key=lambda bus: bus["distance_km"])
    # Read already-published background enrichment only: never run ML or SQL here.

    return {
        "count": len(nearby_buses),
        "total_buses": len(buses),
        "feed_state": get_direct_snapshot_status()["state"],
        "radius_km": radius,
        "data_source": "MARGDARSHI",
        "prediction_enabled": any(bus.get("prediction_enabled") for bus in nearby_buses),
        "enrichment_pending": any(bus.get("enrichment_status") == "pending" for bus in nearby_buses),
        "buses": nearby_buses
    }


app.get("/api/buses")(_fleet_endpoint(get_buses))
app.get("/api/buses/nearby")(_fleet_endpoint(get_nearby_buses))


@app.get("/api/routes")
def get_routes():
    routes = []
    for route in ROUTES:
        points = []
        for name in route.get("points", []):
            coordinate = LANDMARKS.get(name)
            if coordinate:
                points.append({"name": name, "latitude": coordinate[0], "longitude": coordinate[1]})
        if len(points) >= 2:
            routes.append({"id": route.get("id"), "name": route.get("name"), "points": points})
    return {"routes": routes}


def _rank_regional_places(results, query):
    """Prefer Noida/Greater Noida, while retaining other mapped NCR corridors."""
    def normalize(value):
        value = re.sub(r"[^a-z0-9]+", " ", str(value).lower()).strip()
        value = re.sub(r"\b(?:chaar|char|4)\s*murti\b", "char murti", value)
        value = re.sub(r"\b(?:chok|chawk)\b", "chowk", value)
        return re.sub(r"\bsec\s*(?=\d)", "sector ", value)
    q = normalize(query)
    def rank(row):
        name = normalize(row.get("name", ""))
        local = bool(re.search(r"\b(?:noida|gautam buddha nagar|gautam buddh nagar|dadri|jewar)\b", name))
        nearby = "ghaziabad" in name
        return (0 if local else 1 if nearby else 2, 0 if q in name else 1)
    seen = set()
    ordered = []
    for row in sorted(results, key=rank):
        try:
            lat, lon = float(row["latitude"]), float(row["longitude"])
        except (KeyError, TypeError, ValueError):
            continue
        if not (28.10 <= lat <= 28.80 and 77.20 <= lon <= 77.75):
            continue
        key = normalize(row.get("name", ""))
        if key and key not in seen:
            seen.add(key)
            ordered.append(row)
    return ordered[:7]


_place_search_cache = {}
_place_search_lock = threading.Lock()
_photon_lock = threading.Lock()
_photon_next_request = 0.0


def _photon_places(q):
    """Bounded, globally throttled OSM fallback; deploy a dedicated Photon URL for scale."""
    global _photon_next_request
    with _photon_lock:
        now = time.monotonic()
        if now < _photon_next_request:
            return None
        _photon_next_request = now + 2.0
    response = requests.get(os.getenv("PHOTON_SEARCH_URL", "https://photon.komoot.io/api/"),
        params={"q": q, "limit": 10, "lang": "en", "bbox": "77.20,28.10,77.75,28.80",
                "lat": 28.5355, "lon": 77.3910},
        headers={"Accept": "application/json", "User-Agent": "NoidaBusTracker/1.0"}, timeout=4)
    response.raise_for_status()
    results = []
    for feature in response.json().get("features", []):
        coordinates = feature.get("geometry", {}).get("coordinates", [])
        p = feature.get("properties", {})
        if len(coordinates) < 2:
            continue
        parts = [p.get(k) for k in ("name", "street", "district", "city", "county", "state")]
        label = ", ".join(dict.fromkeys(str(x) for x in parts if x))
        if label:
            results.append({"name": label, "latitude": coordinates[1], "longitude": coordinates[0]})
    return _rank_regional_places(results, q)


@app.get("/api/search-location")
def search_location(q: str = Query(..., min_length=2, max_length=120)):
    q = " ".join(q.split())
    key = q.casefold()
    now = time.monotonic()
    with _place_search_lock:
        cached = _place_search_cache.get(key)
        if cached and now - cached[0] < 600:
            return {**cached[1], "cached": True}
    shared = shared_state.read_place(key)
    if shared is not None:
        return {**shared, "cached": True}
    results = []
    success = False
    provider = None
    if geocode_key(MAPTILER_API_KEY):
        try:
            response = geocode_get(
                f"https://api.maptiler.com/geocoding/{requests.utils.quote(q, safe='')}.json",
                params={"key": MAPTILER_API_KEY, "country": "IN", "language": "en",
                        "autocomplete": "true", "limit": 10, "proximity": "77.3910,28.5355",
                        "bbox": "77.20,28.10,77.75,28.80"}, timeout=3)
            response.raise_for_status()
            for feature in response.json().get("features", []):
                coordinates = feature.get("geometry", {}).get("coordinates", [])
                if len(coordinates) < 2:
                    continue
                p = feature.get("properties", {})
                label = feature.get("place_name") or ", ".join(dict.fromkeys(str(x) for x in (p.get("name"), p.get("place_formatted")) if x))
                results.append({"name": label, "latitude": coordinates[1], "longitude": coordinates[0]})
            results = _rank_regional_places(results, q)
            success, provider = True, "maptiler"
        except (requests.RequestException, ValueError, TypeError, KeyError) as error:
            # Do not log upstream URLs, API keys, or user queries.
            print("Place search MapTiler failed:", type(error).__name__, flush=True)
    if not results and len(q) >= 3:
        try:
            fallback = _photon_places(q)
            if fallback is not None:
                results, success, provider = fallback, True, "photon"
        except (requests.RequestException, ValueError, TypeError, KeyError) as error:
            print("Place search fallback failed:", type(error).__name__, flush=True)
    if not success:
        if cached:
            return {**cached[1], "cached": True, "degraded": True}
        return {"count": 0, "results": [], "degraded": True, "provider": None}
    result = {"count": len(results), "results": results, "provider": provider, "degraded": False}
    with _place_search_lock:
        if len(_place_search_cache) >= 500:
            _place_search_cache.pop(next(iter(_place_search_cache)))
        _place_search_cache[key] = (time.monotonic(), result)
    shared_state.store_place(key, result)
    return result


@app.get("/api/admin/route-observations")
def admin_route_observations(response: Response, x_admin_token: str | None = Header(default=None)):
    if not verify_admin_token(x_admin_token):
        raise HTTPException(status_code=401, detail="Unauthorized")
    from services.route_observations import admin_report
    response.headers["Cache-Control"] = "no-store"
    try:
        return admin_report()
    except Exception as error:
        print(f"Route observation report unavailable: {type(error).__name__}", flush=True)
        raise HTTPException(status_code=503, detail="Route observation storage unavailable") from None


@app.get("/admin/route-history", include_in_schema=False)
def route_history_page():
    from pathlib import Path
    import secrets
    from fastapi.responses import HTMLResponse
    nonce = secrets.token_urlsafe(24)
    page = Path(__file__).with_name("admin-route-history.html").read_text(encoding="utf-8")
    return HTMLResponse(page.replace("NONCE_VALUE", nonce), headers={
        "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": (f"default-src 'none'; script-src 'nonce-{nonce}'; "
                                    f"style-src 'nonce-{nonce}'; connect-src 'self'; "
                                    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"),
    })


# Vercel imports main:app. Export a separate ASGI app there so none of the
# primary startup hooks, database jobs, admin routes or ML collectors run.
if os.getenv("VERCEL") == "1":
    from services.gps_backup import app as app
