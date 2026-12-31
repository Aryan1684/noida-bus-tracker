"""Compact Nearby text for the existing Flutter ETA field, before compression."""
from threading import Lock
import json
import math
import re
import time
from datetime import datetime
from functools import lru_cache

from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers, MutableHeaders

from services.approach_eta import with_approach_eta
from services.direction_service import ROUTES, display_route_stop
from services.gps_timestamp import IST, parse_gps_timestamp
from services.history_config import LIVE_HISTORY_SECONDS
from services.stop_names import stop_text
from utils.distance import calculate_distance

DELAY_SECONDS = 180
ROADS = {r["id"]: r for r in ROUTES if r.get("road_legs")}


def clock(stamp):
    return datetime.fromtimestamp(stamp, IST).strftime("%I:%M %p").lstrip("0")


def label(name):
    text = stop_text(" ".join(str(name or "").split()))
    text = re.sub(r" (?:— (?:UP|DOWN)|\((?:R[1-5]|Expressway|Phase 2|UP|DOWN)\))$", "", text)
    return text[:44] if text.lower() not in {"unknown", "unavailable", "unknownroute"} else ""


@lru_cache(maxsize=64)
def platforms(path):
    route = ROADS[path]
    legs = route["road_legs"]
    result = []
    km = 0.0
    for i, name in enumerate(route["points"]):
        if i > route.get("unverified_from_leg", len(legs)):
            break
        if i:
            leg = legs[i-1]
            km += sum(calculate_distance(a[1], a[0], b[1], b[0]) for a, b in zip(leg, leg[1:]))
        lon, lat = legs[i-1][-1] if i else legs[0][0]
        stop = label(display_route_stop(name, path))
        if not re.search(r"reference|approach|via point|depot", stop, re.I):
            result.append((stop, km, lat, lon))
    return result


def continuous_history(bus, fix, now):
    points = sorted(((p["time"], p["latitude"], p["longitude"])
                     for p in bus.get("speed_history") or []
                     if isinstance(p, dict) and all(isinstance(p.get(k), (float, int))
                         and math.isfinite(p[k]) for k in ("time", "latitude", "longitude"))
                     and now-LIVE_HISTORY_SECONDS <= p["time"] < fix), reverse=True)
    newer = fix
    lat, lon = bus.get("latitude"), bus.get("longitude")
    for t, y, x in points:
        elapsed = newer-t
        if elapsed <= 0:
            continue
        if elapsed > 150 or abs(y)>90 or abs(x)>180:
            break
        if lat is not None and lon is not None and calculate_distance(y,x,lat,lon)>elapsed*95/3600+.05:
            break
        yield t,y,x
        newer, lat, lon = t,y,x


def visit(history, lat, lon, before):
    # Only show times for observations actually within 50 m of a platform.
    for t, y, x in history:
        if t < before and abs(y-lat)<.0005 and abs(x-lon)<.0006 and calculate_distance(y,x,lat,lon)<=.05:
            return t
    return None


# Process-local display cache. Never change the shared fleet or live ETA fields.
_last = {}
_guard = Lock()


def saved_times(bus, fix, next_stop, rows=None):
    key = bus.get("bus_id")
    if not isinstance(key, str) or not key:
        return None
    path = bus.get("route_path_id")
    route = bus.get("route_id")
    with _guard:
        old = _last.get(key)
        if old and old[0] < fix:
            del _last[key]
            old = None
        if rows and (not old or old[0] == fix):
            _last[key] = (fix, path, route, next_stop, tuple(rows))
            if len(_last)>512:
                del _last[next(iter(_last))]
        elif old and old[0]==fix and (not path or old[1]==path) and (not route or old[2]==route):
            if not next_stop or next_stop==old[3]:
                return old[4]
    return None


def timeline(bus, now):
    fix = parse_gps_timestamp(bus.get("gps_fix_time") or bus.get("source_timestamp") or bus.get("timestamp"), now)
    if not fix or fix > now+120:
        return "GPS timeline · Waiting for a fix"
    age = max(now-fix, float(bus.get("gps_age_seconds") or 0))
    parked = "stationary" in (bus.get("movement_status"), bus.get("vehicle_status"))
    paused = ((bus.get("enrichment_status")=="pending" and bus.get("eta_source")!="approach") or age > 120 or parked or bus.get("vehicle_status")=="no_signal"
              or any(bus.get(k) for k in ("is_stale","data_stale","snapshot_stale")))
    status = ("GPS delayed" if age >= DELAY_SECONDS else "Stationary" if parked
              else "Last GPS fix" if paused or age>120 else "GPS fix")
    path = bus.get("route_path_id")
    route = ROADS.get(path)
    next_stop = label(bus.get("likely_next_stop") or bus.get("likely_towards"))
    # A refresh may carry a server-validated prior stop. Keep the name only.
    if bus.get("enrichment_status")=="pending" and not next_stop:
        prior = bus.get("previous_route_estimate")
        if isinstance(prior,dict):
            origin = parse_gps_timestamp(prior.get("origin_fix_time"),now)
            if (origin and 0<=now-origin<=120 and origin<=fix
                    and (not path or prior.get("route_path_id")==path)
                    and (not bus.get("route_id") or prior.get("route_id")==bus["route_id"])):
                next_stop = label(prior.get("next_stop"))
    stops = []
    if (route and bus.get("route_id") in (None, route["catalog_id"])
            and str(bus.get("route_confidence")).lower() in ("high","medium")
            and str(bus.get("destination_confidence")).lower()!="unknown"):
        stops = platforms(path)
    matches = [i for i,s in enumerate(stops) if s[0]==next_stop]
    index = matches[0] if len(matches)==1 else None
    rows = ["Route timeline · "+route["catalog_id"] if index is not None else "GPS timeline · IST"]
    history = list(continuous_history(bus,fix,now))
    if index is not None:
        prior = []
        before = fix
        for name, _, lat, lon in reversed(stops[max(0,index-2):index]):
            stamp = visit(history,lat,lon,before)
            if not stamp:
                break
            prior.append(f"✓  {clock(stamp)} · {name}")
            before = stamp
        rows.extend(reversed(prior))
    elif history:
        rows.append(f"·  {clock(history[0][0])} · Previous fix")
    rows.append(f"●  {clock(fix)} · {status}")
    eta = bus.get("eta_minutes")
    last = saved_times(bus,fix,next_stop)
    delayed = age>120 or bus.get("vehicle_status")=="no_signal" or any(
        bus.get(k) for k in ("is_stale","data_stale","snapshot_stale"))
    if delayed and last:
        rows.append("Last estimate · IST")
        rows.extend(last)
    elif not paused and next_stop and bus.get("eta_status")=="arriving":
        rows.append("○  Arriving · "+next_stop)
    elif (not paused and next_stop and bus.get("eta_status")=="estimated"
          and isinstance(eta,(int,float)) and 0<eta<=120):
        first = len(rows)
        arrival = bus.get("eta_arrival_time") or now+eta*60
        rows.append(f"○  ~{clock(arrival)} · {next_stop}")
        speed = bus.get("eta_speed_kmh")
        if index is not None and isinstance(speed,(int,float)) and 3<=speed<=85:
            previous = eta
            for name, km, _, _ in stops[index+1:index+3]:
                minutes = eta+math.ceil(60*(km-stops[index][1])/speed)
                if minutes>60 or minutes<=previous:
                    break
                rows.append(f"○  ~{clock(now+minutes*60)} · {name}")
                previous = minutes
        saved_times(bus,fix,next_stop,rows[first:])
    elif next_stop:
        rows.append("○  "+next_stop+" · ETA paused")
        if index is not None:
            rows.extend("○  "+s[0] for s in stops[index+1:index+3])
    else:
        rows.append("ETA paused" if paused else "Waiting for route match")
    return "\n".join(rows)


def format_response(body, now):
    try:
        data = json.loads(body)
        if not isinstance(data,dict) or not isinstance(data.get("buses"),list):
            return body
        for bus in data["buses"]:
            if not isinstance(bus,dict):
                continue
            try:
                # Older workers may not have calculated a short-range ETA.
                # NearbyCard in 2.1.26 reads eta_status and eta_minutes.
                bus.update(with_approach_eta(bus,now))
                text = timeline(bus,now)
                # This exact build renders "Towards" but not eta_label on its
                # compact card. Only decorate the redundant display hint.
                # Keep the terminal (used by the planner) and stop keys intact.
                toward = bus.get("likely_towards")
                if (not bus.get("likely_destination") and toward
                        and toward == bus.get("likely_next_stop")):
                    clocks = [line for line in text.splitlines() if line.startswith("○  ~")]
                    if clocks:
                        caption = "Last estimate" if "Last estimate · IST" in text else "Estimated arrival"
                        first = clocks[0].split(" · ",1)[0].removeprefix("○  ")
                        bus["likely_towards"] = f"{toward}\n{caption} · {first}"
                if bus.get("enrichment_status")=="pending":
                    # 2.1.26 masks eta_label during enrichment. Its multiline
                    # location caption remains visible in the same card.
                    place = bus.get("nearby_place") or bus.get("location_label") or ""
                    bus["nearby_place"] = (place+"\n\n" if place else "")+text
                else:
                    bus["eta_label"] = text
            except (TypeError,ValueError,KeyError,IndexError,OverflowError,OSError):
                continue
        return json.dumps(data, ensure_ascii=True, separators=(",",":"),allow_nan=False).encode()
    except (ValueError,TypeError):
        return body


class AndroidTimeline:
    """Format only complete Android Nearby responses, including proxied ones."""
    def __init__(self,app):
        self.app = app

    async def __call__(self,scope,receive,send):
        if (scope["type"]!="http" or scope["method"]!="GET" or scope["path"]!="/api/buses/nearby"
                or Headers(scope=scope).get("x-app-platform","").lower()!="android"
                or Headers(scope=scope).get("x-app-version")!="2.1.26"):
            return await self.app(scope,receive,send)
        start = None

        async def respond(message):
            nonlocal start
            if message["type"]=="http.response.start":
                start = message
                return
            if start is not None:
                headers = MutableHeaders(scope=start)
                if (start["status"]==200 and message["type"]=="http.response.body"
                        and not message.get("more_body") and "content-encoding" not in headers
                        and headers.get("content-type","").startswith("application/json")):
                    body = await run_in_threadpool(format_response,message.get("body",b""),time.time())
                    message = dict(message,body=body)
                    headers["Content-Length"] = str(len(body))
                    headers["Cache-Control"] = "no-store"
                    headers.add_vary_header("X-App-Platform, X-App-Version")
                await send(start)
                start = None
            await send(message)
        await self.app(scope,receive,respond)
