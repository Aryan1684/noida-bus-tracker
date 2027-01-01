"""Compact Nearby text for the existing Flutter ETA field, before compression."""
from statistics import median
from threading import Lock
import json
import math
import re
import time
from datetime import datetime
from functools import lru_cache

from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers, MutableHeaders, QueryParams

from services.approach_eta import with_approach_eta, remaining_road, LANDMARKS
from services.direction_service import ROUTES, display_route_stop
from services.gps_timestamp import IST, parse_gps_timestamp
from services.history_config import LIVE_HISTORY_SECONDS
from services.stop_names import stop_text
from services.stationary_stops import stop_index
from utils.distance import calculate_distance

DELAY_SECONDS = 180
ROADS = {r["id"]: r for r in ROUTES if r.get("road_legs")}


def clock(stamp):
    return datetime.fromtimestamp(stamp, IST).strftime("%I:%M %p").lstrip("0")


def label(name):
    text = stop_text(" ".join(str(name or "").split()))
    text = re.sub(r" (?:— (?:UP|DOWN)|\((?:R[1-5]|Expressway|Phase 2|UP|DOWN)\))$", "", text)
    return text[:80] if text.lower() not in {"unknown", "unavailable", "unknownroute"} else ""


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


# Display estimates only. Keep feed timestamps and navigation fields intact.
_last = {}
_guard = Lock()


def estimate(bus, now, fix, name, platform, parked, delayed):
    if (not name or bus.get("gps_anomaly") or bus.get("possible_diversion")
            or bus.get("gps_route_anomaly") or bus.get("route_match_status")=="off_route"):
        return None
    key = bus.get("bus_id")
    identity = (bus.get("route_id"), bus.get("route_path_id"), name)
    with _guard:
        old = _last.get(key)
    if old and (old[0] != identity or not 0 <= fix-old[1] <= 150):
        old = None
    speed = bus.get("eta_speed_kmh")
    if not isinstance(speed, (int,float)) or not 4<=speed<=85:
        speeds = [p["speed"] for p in bus.get("speed_history") or [] if isinstance(p,dict)
                  and isinstance(p.get("time"),(float,int)) and now-LIVE_HISTORY_SECONDS<=p["time"]<=fix
                  and isinstance(p.get("speed"),(float,int)) and 4<=p["speed"]<=75]
        speed = old[2] if old else median(speeds[-20:]) if len(speeds)>=3 else 18
    minutes = bus.get("eta_minutes")
    duration = None
    if bus.get("eta_status")=="estimated" and isinstance(minutes,(float,int)) and 0<minutes<=120:
        duration = minutes*60
        if not parked and not delayed and bus.get("eta_arrival_time"):
            duration = max(60,bus["eta_arrival_time"]-now)
    elif old and (old[1]==fix or parked):
        duration = old[3]
    else:
        stop = platform[2:] if platform else LANDMARKS.get(bus.get("likely_next_stop") or bus.get("likely_towards")) or LANDMARKS.get(name)
        here = bus.get("latitude"),bus.get("longitude")
        if stop and all(isinstance(v,(float,int)) and math.isfinite(v) for v in here):
            km = remaining_road(here,stop,bus.get("gps_heading"),bus.get("route_path_id"))
            if km is None:
                km = calculate_distance(*here,*stop)
            if 0<=km<=15:
                duration = max(60,round(km*3600/speed))
    if duration is None:
        return None
    start = None
    if parked:
        start = old[4] if old and old[4] is not None else now
    if isinstance(key,str) and key:
        with _guard:
            if key not in _last or _last[key][1]<=fix:
                _last[key] = (identity,fix,speed,duration,start)
            if len(_last)>512:
                del _last[next(iter(_last))]
    departure = now if start is None else start+120*(1+int(max(0,now-start)//120))
    return departure+duration,speed


def nearby_platform(lat, lon):
    """A GPS point within 50 metres indicates proximity, not a stop visit."""
    if not all(isinstance(n,(float,int)) and math.isfinite(n) for n in (lat,lon)):
        return ""
    a,b = int(lat*1000),int(lon*1000)
    index = stop_index()
    names = {label(entry[2]) for x in range(a-1,a+2) for y in range(b-1,b+2)
             for entry in index.get((x,y),())
             if calculate_distance(lat,lon,*entry[:2])<=.05}
    return names.pop() if len(names)==1 else ""


def timeline(bus, now, display=None, compact=None):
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
    # The installed card exposes a single bold text block. Use short lines
    # with the same left edge for observations, the current fix and arrivals.
    card = ["Route timeline · IST" if index is not None else "GPS timeline · IST"]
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
        if prior:
            card.append(prior[0])
    elif history:
        stamp,lat,lon = history[0]
        name = nearby_platform(lat,lon)
        rows.append(f"·  {clock(stamp)} · Previous fix"+(" near "+name if name else ""))
        card.append(f"✓  {clock(stamp)} · "+("Near "+name if name else "Previous fix"))
    here = (None if bus.get("nearby_place_source") == "gps_depot" else
            label(bus.get("stopped_at")) or nearby_platform(bus.get("latitude"),bus.get("longitude")))
    rows.append(f"●  {clock(fix)} · {status}"+(" · Near "+here if here else ""))
    card.append(f"●  {clock(fix)} · {status}")
    place = here or label(bus.get("nearby_place") or bus.get("location_label"))
    if place:
        card.append("     "+place.split(",")[0])
    delayed = age>=120 or bus.get("vehicle_status")=="no_signal" or any(
        bus.get(k) for k in ("is_stale","data_stale","snapshot_stale"))
    prediction = estimate(bus,now,fix,next_stop,stops[index] if index is not None else None,parked,delayed)
    if prediction:
        arrival,speed = prediction
        if display is not None and parked and not delayed and bus.get("likely_next_stop"):
            display.update(eta_minutes=max(1,math.ceil((arrival-now)/60)),eta_status="estimated",
                           eta_source="stationary_estimate",eta_arrival_time=arrival,
                           eta_min=None,eta_max=None)
        def add_stop(name, stamp):
            minutes=max(1,math.ceil((stamp-now)/60))
            card.extend([f"○  {name}", f"     ~{clock(stamp)}  ·  {minutes} min"])
            rows.append(f"○  ~{clock(stamp)} · {minutes} min · {name}")
        add_stop(next_stop,arrival)
        if index is not None:
            for name,km,_,_ in stops[index+1:index+3]:
                add_stop(name,arrival+3600*(km-stops[index][1])/speed)
    elif next_stop and not paused and bus.get("eta_status")=="arriving":
        rows.append("○  Arriving · "+next_stop)
    elif next_stop:
        rows.append("○  "+next_stop)
    else:
        rows.append("Waiting for route match")
    if not prediction and next_stop:
        card.append(rows[-1])
    if compact is not None:
        compact.extend(card)
    return "\n".join(rows)


def nearby_card_request(query):
    """Build 46 uses 1–15 km in Nearby. Its night planner always sends
    both stop coordinates with exactly five decimals (journey.dart).
    Keep planner destinations machine-readable on ambiguous requests.
    """
    params = QueryParams(query)
    coords = [params.get(key, "") for key in ("lat","lon")]
    return (params.get("radius") in {"1","3","5","10","15","1.0","3.0","5.0","10.0","15.0"}
            and all(coords) and not all(re.fullmatch(r"-?\d+\.\d{5}", v) for v in coords))


def card_caption(bus, text, nearby):
    # NearbyCard picks the first non-empty string, even when GPS is stale.
    terminal = bus.get("likely_destination")
    if isinstance(terminal,str) and terminal:
        if not nearby:
            return
        field, heading = "likely_destination", terminal.split("\n",1)[0]
    else:
        toward = bus.get("likely_towards") or bus.get("likely_next_stop")
        heading = label(str(toward or "").split("\n",1)[0]) or "Unconfirmed"
        field = "likely_towards"
    bus[field] = heading+"\n\n"+text


def format_response(body, now, nearby=False):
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
                compact = []
                text = timeline(bus,now,display=bus,compact=compact)
                card_caption(bus,"\n".join(compact) or text,nearby)
                # Build 46 also hides the ETA field on stale fixes.
                fix = parse_gps_timestamp(bus.get("gps_fix_time") or bus.get("source_timestamp") or bus.get("timestamp"),now)
                stale = (not fix or now-fix>=120 or float(bus.get("gps_age_seconds") or 0)>=120
                         or bus.get("vehicle_status")=="no_signal" or bus.get("gps_freshness") in ("stale","unknown")
                         or any(bus.get(k) for k in ("is_stale","data_stale","snapshot_stale")))
                if bus.get("enrichment_status")=="pending" or stale:
                    # 2.1.26 masks eta_label during enrichment. Its multiline
                    # location caption remains visible in the same card.
                    place = bus.get("nearby_place") or bus.get("location_label") or ""
                    bus["nearby_place"] = (place+"\n\n" if place else "")+text
                if bus.get("enrichment_status")!="pending":
                    bus["eta_label"] = text
            except (TypeError,ValueError,KeyError,IndexError,OverflowError,OSError,AttributeError):
                # A malformed optional history sample must not blank the card.
                card_caption(bus,"GPS timeline · Waiting for a fix",nearby)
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
                    nearby = nearby_card_request(scope.get("query_string",b""))
                    body = await run_in_threadpool(format_response,message.get("body",b""),time.time(),nearby)
                    message = dict(message,body=body)
                    headers["Content-Length"] = str(len(body))
                    headers["Cache-Control"] = "no-store"
                    headers.add_vary_header("X-App-Platform, X-App-Version")
                await send(start)
                start = None
            await send(message)
        await self.app(scope,receive,respond)
