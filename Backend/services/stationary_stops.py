"""Stationary stop hints from the current visit, never from a timetable."""
from functools import lru_cache

from services.depot_stops import parked_depot
from services.direction_service import LANDMARKS, ROUTES, nearest_segment, calculate_bearing, calculate_bearing_difference
from services.early_routes import _label
from services.gps_timestamp import parse_gps_timestamp
from services.history_config import LIVE_HISTORY_SECONDS
from services.stop_continuity import can_keep, number, position
from utils.distance import calculate_distance


STOP_RADIUS_KM = 0.150


@lru_cache(maxsize=1)
def stop_index():
    index = {}
    for route in ROUTES:
        legs = route.get("road_legs") or []
        cutoff = route.get("unverified_from_leg")
        for i, name in enumerate(route["points"]):
            if cutoff is not None and i > cutoff:
                continue
            incoming = legs[i-1] if i and i <= len(legs) else None
            if not legs:
                lat, lon = LANDMARKS[name]
            elif incoming or (i == 0 and legs[0]):
                lon, lat = incoming[-1] if incoming else legs[0][0]
            else:
                continue
            label = _label({"to": name}, route)
            if any(word in label.lower() for word in ("reference", "approach", "via point", "depot")):
                continue
            nxt = None
            if i+1 < len(route["points"]) and (cutoff is None or i < cutoff):
                nxt = _label({"to": route["points"][i+1]}, route)
                if any(word in nxt.lower() for word in ("reference", "approach", "via point", "depot")):
                    nxt = None
            leg = dict(points=route["points"][i-1:i+1]) if i else None
            if incoming:
                leg["road_legs"] = [incoming]
            index.setdefault((int(lat*1000), int(lon*1000)), []).append(
                (lat, lon, label, nxt, route["id"], route.get("catalog_id"), leg))
    return index


def _stationary_fix(bus, now):
    speed = number(bus.get("speed"))
    if (speed is None or speed != 0 or bus.get("speed_valid") is False
            or bus.get("vehicle_status") in ("offline", "no_signal", "unavailable")
            or bus.get("gps_freshness") in ("stale", "unknown")
            # Repeated stationary packets can be flagged stale even within
            # the 120 s location window. Never refresh the original fix time.
            or (bus.get("data_stale") and not (bus.get("fix_unchanged")
                                               and bus.get("gps_freshness") == "fresh"))
            or bus.get("snapshot_stale") or bus.get("is_stale")):
        return None
    fix = parse_gps_timestamp(bus.get("gps_fix_time") or bus.get("source_timestamp") or bus.get("timestamp"), now)
    here = position(bus)
    if not here or fix is None or not 0 <= now-fix <= 120:
        return None
    return here, fix


SECTOR90_PARKING = (28.5149, 77.40855)


def sector90_parking(buses, now):
    """Count distinct fresh stopped vehicles before nearby radius filtering."""
    parked = set()
    for bus in buses:
        key = str(bus.get("bus_id") or "").strip().upper()
        sample = _stationary_fix(bus, now)
        if key and sample and calculate_distance(*sample[0], *SECTOR90_PARKING) <= STOP_RADIUS_KM:
            parked.add(key)
    return parked if len(parked) >= 10 else set()


def stopped_card(bus, now, parking=()):
    sample = _stationary_fix(bus, now)
    if not sample:
        return bus
    here, fix = sample
    history = bus.get("speed_history")
    clustered = (str(bus.get("bus_id") or "").strip().upper() in parking
                 and calculate_distance(*here, *SECTOR90_PARKING) <= STOP_RADIUS_KM)
    depot = "Sector 90 Depot" if clustered else parked_depot(here, fix, history)
    if depot:
        result = dict(bus, likely_depot=depot, nearby_place=("At " if clustered else "Likely at ") + depot,
                      nearby_place_source="gps_depot", movement_status="stationary",
                      likely_next_stop=None, likely_towards=None, stop_source=None,
                      eta_minutes=None, eta_min=None, eta_max=None, eta_status="unavailable",
                      eta_label="ETA unavailable while parked")
        result.pop("previous_route_estimate", None)
        result.pop("stopped_at", None)
        return result
    a, b = (int(v*1000) for v in here)
    candidates = []
    for x in range(a-2, a+3):
        for y in range(b-2, b+3):
            for entry in stop_index().get((x,y), ()):
                lat, lon, label, nxt, path, family, leg = entry
                if bus.get("route_path_id") and bus["route_path_id"] != path:
                    continue
                if bus.get("route_id") and bus["route_id"] != family:
                    continue
                distance = calculate_distance(*here, lat, lon)
                if distance <= STOP_RADIUS_KM + 1e-9:
                    candidates.append((distance, entry))
    if not candidates:
        return bus
    nearest, entry = min(candidates, key=lambda pair: pair[0])
    current = entry[2]
    if any(d < nearest + .005 and c[2] != current for d, c in candidates):
        return bus
    candidates = [c for _, c in candidates if c[2] == current]
    # The current stop needs only a fresh stationary fix. Direction needs evidence.
    if not isinstance(history, list):
        history = []
    approach = None
    last = fix
    for point in reversed(history):
        if not isinstance(point, dict):
            break
        stamp = number(point.get("time"))
        if stamp is None or stamp >= last:
            continue
        if last-stamp > 120 or fix-stamp > min(300, LIVE_HISTORY_SECONDS):
            break
        last = stamp
        pos = position(point)
        velocity = number(point.get("speed"))
        if not pos or velocity is None:
            break
        distance = calculate_distance(*pos, *here)
        if velocity >= 3 and distance >= .060:
            if distance <= .6:
                approach = pos
            break
        if distance > STOP_RADIUS_KM:
            break
    result = dict(bus, stopped_at=current, nearby_place="Stopped at " + current,
                  nearby_place_source="gps_stop", movement_status="stationary",
                  eta_minutes=None, eta_min=None, eta_max=None, eta_status="unavailable",
                  eta_label="ETA unavailable while stopped")
    prior = bus.get("previous_route_estimate")
    prior_path = prior.get("route_path_id") if can_keep(bus, prior, now) else None
    options = set()
    for lat, lon, _, nxt, path, family, leg in candidates:
        if (path == prior_path and prior["next_stop"] in (current, nxt)) or (
                bus.get("route_path_id") == path and (
                    bus.get("route_confidence") in ("High", "Medium")
                    or bus.get("stop_source") == "stationary_history")):
            options.add(nxt)
        elif approach and leg and (leg.get("road_legs") or bus.get("route_path_id") == path):
            segment = nearest_segment(*approach, leg)
            if (segment and segment["distance"] <= .045 and
                    calculate_bearing_difference(segment["bearing"], calculate_bearing(*approach, *here)) < 55):
                options.add(nxt)
    # Never keep the just-reached stop as the next one, or cross a terminus.
    unsafe = (bus.get("gps_route_anomaly") or bus.get("possible_diversion")
              or bus.get("route_match_status") == "off_route")
    following = next(iter(options)) if len(options) == 1 and not unsafe else None
    if following == current:
        following = None
    result.pop("previous_route_estimate", None)
    result.update(likely_next_stop=following, likely_towards=following,
                  stop_source="stationary_history" if following else None)
    if following:
        result["route_confidence"] = "Low"
    return result
