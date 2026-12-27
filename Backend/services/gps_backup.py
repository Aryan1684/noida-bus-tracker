"""Read-only standby. One public snapshot per warm instance, with no database."""
import threading
import time

import requests
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from services.gps_service import GPS_API_URL, get_direct_live_buses

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(CORSMiddleware, allow_origins=["https://noidabus.netlify.app"],
                   allow_origin_regex=r"https://deploy-preview-[0-9]+--noidabus\.netlify\.app",
                   allow_methods=["GET"], expose_headers=["X-Tracker-Poll-After"])
_lock = threading.Lock()
_snapshot = ()
_last_success = 0
_retry_at = 0


def collect():
    # Single bounded attempt. Do not forward any caller headers or query parameters.
    with requests.post(GPS_API_URL, timeout=(3, 7), allow_redirects=False, headers={
        "Accept": "application/json", "Origin": "https://margdarshi.upsrtcvlt.com",
        "Referer": "https://margdarshi.upsrtcvlt.com/",
    }) as response:
        if response.status_code != 200:
            raise RuntimeError("GPS feed unavailable")
        rows = response.json()
    return get_direct_live_buses(rows, gps_only=True)


def fresh(rows, now):
    result = []
    for row in rows:
        fix = row.get("gps_fix_time")
        if not fix or not -30 <= now - fix < 120 or row.get("vehicle_status") == "no_signal":
            continue
        bus = dict(row, gps_age_seconds=max(0, int(now - fix)), snapshot_age_seconds=0,
                   snapshot_stale=False, prediction_enabled=False, forecast_3m_available=False)
        bus["gps_heading"] = bus["heading"]
        result.append(bus)
    return result


@app.get("/")
@app.get("/api/livez")
@app.get("/api/health")
def health():
    return {"status": "ok", "mode": "gps-only", "live_gps_collector_running": False,
            "cached_fixes": len(fresh(_snapshot, time.time()))}


@app.get("/api/gps-backup")
@app.get("/api/buses")
def fleet():
    global _snapshot, _last_success, _retry_at
    with _lock:
        if time.monotonic() >= _retry_at:
            try:
                rows = fresh(collect(), time.time())
                if rows:
                    _snapshot = tuple(rows)
                    _last_success = time.monotonic()
                _retry_at = time.monotonic() + (40 if rows else 15)
            except (requests.RequestException, RuntimeError, ValueError, TypeError, OverflowError):
                _retry_at = time.monotonic() + 15
        buses = fresh(_snapshot, time.time()) if time.monotonic() - _last_success < 90 else []
    if not buses:
        return JSONResponse({"detail":{"code":"gps_unavailable"}}, 503,
                            headers={"Cache-Control":"no-store","Retry-After":"15"})
    return JSONResponse({"mode":"gps-only","feed_state":"available","count":len(buses),
                         "buses":buses,"prediction_enabled":False,"enrichment_pending":False},
                        headers={"Cache-Control":"no-store","X-Tracker-Poll-After":"30"})
