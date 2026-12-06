"""Read-only emergency API. No upstream polling, analytics writes, or model training."""
import json
import math
import os
import time
from contextlib import closing

import psycopg
from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI(title="Noida Bus Tracker - Emergency Standby", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(CORSMiddleware, allow_origins=["https://noidabus.netlify.app"], allow_methods=["GET"], allow_headers=["Content-Type", "Cache-Control"], expose_headers=["Retry-After", "X-Tracker-Poll-After"])
MAX_AGE = 900
MESSAGE = "Our primary tracking service is temporarily unavailable. Showing last known bus positions, not live GPS."

def unavailable(code="standby_unavailable", message="Live tracking is temporarily unavailable. Please try again in a little while."):
    return JSONResponse(status_code=503, content={"detail":{"code":code,"message":message}}, headers={"Cache-Control":"no-store","Retry-After":"45"})

def read_snapshot():
    url = os.getenv("STANDBY_DATABASE_URL")
    if not url:
        return None
    with closing(psycopg.connect(url, connect_timeout=4, options="-c statement_timeout=3000 -c default_transaction_read_only=on")) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT captured_at, buses FROM public.tracker_standby_snapshot WHERE id = 1")
            row = cur.fetchone()
    if row is None:
        return None
    ts, buses = row
    age = time.time() - float(ts)
    if not 0 <= age <= MAX_AGE or not isinstance(buses, list) or len(buses) > 2000:
        return None
    return age, buses

def maintenance():
    url = os.getenv("STANDBY_MAINTENANCE_DATABASE_URL")
    if not url:
        raise RuntimeError("maintenance gate not configured")
    with closing(psycopg.connect(url, connect_timeout=4, options="-c statement_timeout=3000 -c default_transaction_read_only=on")) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT enabled, message, expires_at FROM public.maintenance_settings WHERE id=1")
            row = cur.fetchone()
    if row is None:
        raise RuntimeError("maintenance state unknown")
    enabled, message, expiry = row
    return bool(enabled and (expiry is None or expiry > int(time.time()*1000))), message, expiry

def distance(lat, lon, a, b):
    dlat, dlon = math.radians(a-lat), math.radians(b-lon)
    h = math.sin(dlat/2)**2 + math.cos(math.radians(lat))*math.cos(math.radians(a))*math.sin(dlon/2)**2
    return 6371*2*math.asin(math.sqrt(min(1,max(0,h))))

def response_for(lat=None, lon=None, radius=5):
    try:
        enabled, msg, expiry = maintenance()
        if enabled:
            return JSONResponse(status_code=503, content={"maintenance":True,"message":msg,"expires_at":expiry},headers={"Cache-Control":"no-store","Retry-After":"45"})
        snapshot = read_snapshot()
    except Exception:
        return unavailable()
    if snapshot is None:
        return unavailable("expired")
    age, records = snapshot
    buses = []
    now = time.time()
    for r in records:
        if not isinstance(r, dict):
            continue
        try:
            a,b = float(r["latitude"]),float(r["longitude"])
            if not -90<=a<=90 or not -180<=b<=180:
                continue
        except (ValueError,TypeError,KeyError):
            continue
        # Snapshot age does not equal each vehicle's GPS fix age.
        try:
            fix = float(r.get('gps_fix_time'))
            if fix >= 1e15: fix /= 1e6
            elif fix >= 1e12: fix /= 1000
            if math.isfinite(fix) and fix >= 946684800 and fix <= now + 120 and now - fix >= 3600:
                continue
        except (ValueError, TypeError):
            try:
                if float(r.get('gps_age_seconds')) + age >= 3600:
                    continue
            except (ValueError, TypeError):
                pass
        # Never supply live motion, ETA, or forecast on the emergency snapshot.
        bus = {k:r[k] for k in ("bus_id","depot_name","fuel_type","latitude","longitude","timestamp","source_timestamp","gps_fix_time","route_id","route_path_id") if k in r}
        bus.update(latitude=a,longitude=b,data_stale=True,is_stale=True,snapshot_stale=True,snapshot_age_seconds=int(age),vehicle_status="no_signal",movement_is_current=False,movement_label="Last known position",heading=None,gps_heading=None,prediction_applied=False,prediction_available=False,forecast_3m_available=False,forecast_3m=None,eta_minutes=None,eta_status="unavailable",speed_valid=False,speed=None)
        if lat is not None:
            d=distance(lat,lon,a,b)
            if d>radius:
                continue
            bus["distance_km"]=round(d,2)
        buses.append(bus)
    if lat is not None:
        buses.sort(key=lambda b:b["distance_km"])
    return JSONResponse(content={"count":len(buses),"total_buses":len(records),"buses":buses,"feed_state":"standby_last_known","standby":True,"message":MESSAGE,"data_source":"MARGDARSHI","prediction_enabled":False,"enrichment_pending":False,"radius_km":radius,"snapshot_age_seconds":int(age)},headers={"Cache-Control":"no-store","X-Tracker-Poll-After":"45"})

@app.get("/api/health")
def health():
    try:
        enabled,_,_=maintenance()
        s=read_snapshot()
        if s is not None and not enabled:
            return {"status":"standby_last_known","snapshot_age_seconds":int(s[0]),"bus_count":len(s[1])}
    except Exception:
        pass
    return unavailable()

@app.get("/api/buses")
def fleet():
    return response_for()

@app.get("/api/buses/nearby")
def nearby(lat:float=Query(...,ge=-90,le=90),lon:float=Query(...,ge=-180,le=180),radius:float=Query(5,gt=0,le=25)):
    return response_for(lat,lon,radius)

@app.get("/")
def root():
    return {"service":"Noida Bus Tracker standby","mode":"read-only emergency snapshot","health":"/api/health"}
