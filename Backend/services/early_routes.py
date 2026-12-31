"""Response-only hints for Nearby. Never add these to learned or assigned routes."""
import math
import re
from functools import lru_cache

from services.direction_service import (
    ROUTES, calculate_bearing, calculate_bearing_difference, display_route_stop, nearest_segment,
)
from services.gps_timestamp import PUBLIC_BUS_MAX_AGE_SECONDS, parse_gps_timestamp
from services.route_observations import catalogue, distances
from utils.distance import calculate_distance

# 29 Dec 2026 GPS observations. West and Dankaur are areas, not route codes.
_AIRPORT = ("R2", "N-R8", "Y-R26")
_GROUPS = {
    ("R4",): "UP21GT2039 UP21GT2041",
    ("R3",): "UP21GT2023 UP21GT2036",
    ("R1",): "UP14TT1671 UP14TT1680",
    ("Via Vijay Nagar",): "UP14RT9754 UP14TT1669",
    _AIRPORT: "UP21FT7963 UP21GT2043 UP16ST7210 UP21FT7964",
    ("Expressway",): "UP70PT6855 UP14TT1675 UP14TT1676 UP21GT2143 UP70PT7567 UP80LT4117 UP21GT2030",
    ("R1", "R2", "Via Vijay Nagar"): "UP80LT4113 UP80LT4120 UP70PT6268",
}
CANDIDATES = {reg: families for families, group in _GROUPS.items() for reg in group.split()}


def _number(value):
    if isinstance(value, bool):
        raise ValueError
    number = float(value)
    if not math.isfinite(number):
        raise ValueError
    return number


def _recent(bus, fix, lat, lon):
    """Only consecutive fixes from the last two minutes can separate parallel roads."""
    history = bus.get("speed_history")
    if not isinstance(history, list):
        return ()
    rows = []
    for point in reversed(history[-5:]):
        if not isinstance(point, dict):
            break
        stamp = parse_gps_timestamp(point.get("time"), fix)
        if stamp is None or stamp < fix - 120:
            break
        if stamp >= fix:
            continue
        coord = (_number(point.get("latitude")), _number(point.get("longitude")))
        if rows and stamp >= rows[-1][0]:
            break
        km = calculate_distance(lat, lon, *coord)
        if km > .03 * (fix - stamp) + .03:
            break
        if km >= .04:
            rows.append((stamp, coord))
    return tuple(coord for _, coord in rows)


def _label(segment, route):
    name = display_route_stop(segment["to"], route["id"])
    # Strip catalogue-only suffixes so identical stops compare equal across paths.
    if name.endswith((" — UP", " — DOWN")):
        return name.rsplit(" — ", 1)[0]
    return re.sub(r"(?: \((?:R[1-5]|N-R8|Y-R26|Vijay|Phase 2|Expressway|DOWN|UP)"
                  r"(?: UP| DOWN)?\)| UP| DOWN)+$", "", name)


@lru_cache(maxsize=1)
def _legs():
    # Limit nearest_segment to nearby legs on a cold cache (one pass per GPS fix).
    result = []
    for route in ROUTES:
        for i, leg in enumerate(route.get("road_legs") or ()):
            if len(leg) < 2:
                continue
            xs, ys = zip(*leg)
            result.append((min(xs) - .001, max(xs) + .001, min(ys) - .001, max(ys) + .001,
                           route, dict(points=route["points"][i:i+2], road_legs=[leg])))
    return result


@lru_cache(maxsize=512)
def _match(families, lat, lon, heading, recent):
    # Cache geometry only. Freshness and eligibility are checked on every request.
    index = catalogue()[1]
    roads = distances(lat, lon, index)
    best = min((d for d, _ in roads.values()), default=300)
    plausible = {key for key, (d, _) in roads.items() if d <= min(80, best + 35)}
    if not plausible.intersection(families):
        return None
    history = [distances(*coord, index) for coord in recent]
    closest = {}
    for west, east, south, north, route, leg in _legs():
        if route["catalog_id"] not in plausible or not (west <= lon <= east and south <= lat <= north):
            continue
        segment = nearest_segment(lat, lon, leg)
        previous = closest.get(route["id"])
        if segment and (not previous or segment["distance"] < previous[0]["distance"]):
            closest[route["id"]] = segment, route
    matches = []
    for segment, route in closest.values():
        if (segment["distance"] > .08
                or calculate_bearing_difference(heading, segment["bearing"]) > 35):
            continue
        matches.append((route["catalog_id"], _label(segment, route)))
    options = {family for family, _ in matches}
    candidates = options.intersection(families)
    if not candidates:
        return None
    # Never force a historical assignment through a turn onto another corridor.
    for row in history:
        candidates = {key for key in candidates if row.get(key, (999,))[0] <= 100}
        if not candidates:
            return None
    if len(history) >= 2:
        options = {key for key in options if sum(row.get(key, (999,))[0] > 120 for row in history) < 2}
    if not options.intersection(candidates):
        return None
    # Expressway describes the road, not a terminal. Airport services also
    # use it, but their sparse stop lists skip local expressway landmarks.
    if families == ("Expressway",) and options <= {"Expressway", "N-R8", "Y-R26"}:
        options = {"Expressway"}
    stops = {stop for key, stop in matches if key in options}
    if len(stops) != 1:
        return None
    family = next(iter(options)) if len(options) == 1 else None
    if families == _AIRPORT:
        # Airport proximity cannot identify a city terminus or service number.
        family = None
    elif family and len(families) > 1:
        # Broad area observations need two fixes distinct from the other candidates.
        if any(sum(row.get(other, (999,))[0] > 120 for row in history) < 2
               for other in families if other != family):
            family = None
    return family, stops.pop()


def with_early_route(bus, now):
    registration = str(bus.get("bus_id") or "").strip().upper()
    families = CANDIDATES.get(registration)
    if (not families or bus.get("route_id") or bus.get("route_path_id")
            or bus.get("vehicle_status") != "live" or bus.get("speed_valid") is False
            or bus.get("is_stale") or bus.get("snapshot_stale") or bus.get("data_stale")
            or bus.get("movement_status") == "stationary" or bus.get("gps_route_anomaly")
            or bus.get("route_match_status") == "off_route" or bus.get("eta_minutes") is not None
            or bus.get("stop_source") in ("previous_estimate", "corridor_history")
            or str(bus.get("route_confidence")).lower() in ("medium", "high")):
        return bus
    fix = parse_gps_timestamp(bus.get("gps_fix_time") or bus.get("timestamp"), now)
    if fix is None or not 0 <= now - fix <= 120:
        return bus
    try:
        lat, lon = _number(bus.get("latitude")), _number(bus.get("longitude"))
        if not (-90 <= lat <= 90 and -180 <= lon <= 180 and 3 <= _number(bus.get("speed")) <= 110):
            return bus
        if bus.get("gps_age_seconds") is not None:
            age = _number(bus["gps_age_seconds"]) + _number(bus.get("snapshot_age_seconds") or 0)
            if not 0 <= age <= 120:
                return bus
        recent = _recent(bus, fix, lat, lon)
        heading = bus.get("gps_heading")
        if heading is None:
            heading = calculate_bearing(*recent[0], lat, lon) if recent else bus.get("heading")
        heading = _number(heading)
        if not 0 <= heading <= 360:
            return bus
        if recent and calculate_bearing_difference(heading, calculate_bearing(*recent[0], lat, lon)) > 75:
            return bus
        result = _match(families, lat, lon, heading, recent)
    except (ValueError, TypeError, OverflowError):
        return bus
    if not result:
        return bus
    family, stop = result
    if families == _AIRPORT:
        if not stop.startswith(("Pari Chowk", "Galgotia University", "Noida International Airport")):
            return bus
        if registration == "UP21FT7964" and stop.startswith("Noida International Airport"):
            return bus
    elif stop.startswith(("Galgotia University", "Noida International Airport")):
        return bus
    return dict(bus, route_id=family, route=family or "Shared corridor", route_confidence="Low",
                route_source="early_gps", route_origin_fix_time=fix,
                likely_next_stop=stop, likely_towards=stop, stop_source="early_gps",
                likely_destination=None, destination_confidence="Unknown",
                eta_minutes=None, eta_min=None, eta_max=None, eta_status="unavailable",
                eta_label="ETA unavailable while estimates refresh")


@lru_cache(maxsize=512)
def _stationary_family(families, lat, lon, recent):
    index = catalogue()[1]
    roads = distances(lat, lon, index)
    best = min((d for d, _ in roads.values()), default=300)
    options = {key for key, (d, _) in roads.items() if d <= min(80, best + 35)}
    if families == ("Expressway",):
        options -= {"N-R8", "Y-R26"}
    if len(options) != 1 or not options.intersection(families):
        return None
    family = options.pop()
    # A West observation alone cannot distinguish R1, R2 and Vijay Nagar.
    if len(families) > 1 and len(recent) < 2:
        return None
    for point in recent:
        row = distances(*point, index)
        if row.get(family, (999,))[0] > 100:
            return None
        if any(row.get(other, (999,))[0] <= 120 for other in families if other != family):
            return None
    return family


def with_route_only(bus, now):
    """Keep the corridor on a stopped or last-known marker without implying motion."""
    families = CANDIDATES.get(str(bus.get("bus_id") or "").strip().upper())
    if (not families or families == _AIRPORT or bus.get("route_id") or bus.get("route_path_id")
            or bus.get("gps_route_anomaly") or bus.get("route_match_status") == "off_route"
            or str(bus.get("route_confidence")).lower() in ("medium", "high")):
        return bus
    fix = parse_gps_timestamp(bus.get("gps_fix_time") or bus.get("source_timestamp")
                              or bus.get("timestamp"), now)
    if fix is None or not 0 <= now - fix < PUBLIC_BUS_MAX_AGE_SECONDS:
        return bus
    try:
        stale = (now - fix > 120 or bus.get("is_stale") or bus.get("data_stale")
                 or bus.get("snapshot_stale") or bus.get("vehicle_status") == "no_signal")
        if not stale and bus.get("gps_age_seconds") is not None:
            stale = _number(bus["gps_age_seconds"]) + _number(bus.get("snapshot_age_seconds") or 0) > 120
        if not stale and (bus.get("eta_minutes") is not None or bus.get("stop_source") == "corridor_history"):
            return bus
        if not stale and not (bus.get("vehicle_status") == "stationary"
                              or bus.get("movement_status") == "stationary"
                              or (bus.get("vehicle_status") == "live" and bus.get("speed_valid") is not False
                                  and 0 <= _number(bus.get("speed")) < 3)):
            return bus
        lat, lon = _number(bus.get("latitude")), _number(bus.get("longitude"))
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            return bus
        family = _stationary_family(families, lat, lon, _recent(bus, fix, lat, lon))
        if not family:
            return bus
    except (ValueError, TypeError, OverflowError):
        return bus
    return dict(bus, route_id=family, route=family, route_confidence="Low",
                route_source="last_known_gps" if stale else "stationary_gps",
                route_origin_fix_time=fix, likely_destination=None, destination_confidence="Unknown",
                likely_next_stop=None, likely_towards=None, stop_source=None,
                eta_minutes=None, eta_min=None, eta_max=None, eta_status="unavailable",
                eta_label="ETA unavailable")
