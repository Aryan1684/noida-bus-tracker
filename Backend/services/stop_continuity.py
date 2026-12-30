"""Bounded reuse of a completed label. No GPS position or ETA is carried."""
from math import isfinite

from services.direction_service import LANDMARKS, ROUTES, display_route_stop
from services.gps_timestamp import parse_gps_timestamp
from utils.distance import calculate_distance


def number(value):
    try:
        n = float(value)
        return n if isfinite(n) else None
    except (ValueError, TypeError, OverflowError):
        return None


def position(row):
    lat, lon = number(row.get("latitude")), number(row.get("longitude"))
    if lat is not None and lon is not None and abs(lat) <= 90 and abs(lon) <= 180:
        return lat, lon


def crossed_stop(prior, anchor, here):
    """Reject a pending label if a short GPS segment straddles its known stop."""
    path = prior.get("route_path_id")
    if not path or not anchor or not here:
        return False
    route = next((r for r in ROUTES if r["id"] == path), None)
    if not route:
        return False
    targets = [LANDMARKS[name] for name in route["points"]
               if name in LANDMARKS and display_route_stop(name, path) == prior["next_stop"]]
    if len(targets) != 1:
        return False
    target = targets[0]
    span = calculate_distance(*anchor, *here)
    before = calculate_distance(*anchor, *target)
    after = calculate_distance(*here, *target)
    return .06 < after and .08 < span < 2 and before + after - span < .025


def can_keep(bus, prior, now):
    if not isinstance(prior, dict):
        return False
    stop = prior.get("next_stop")
    origin = parse_gps_timestamp(prior.get("origin_fix_time"), now)
    fix = parse_gps_timestamp(bus.get("gps_fix_time") or bus.get("source_timestamp") or bus.get("timestamp"), now)
    if (not isinstance(stop, str) or stop.strip().lower() in ("", "unknown", "unknownroute", "unavailable")
            or origin is None or fix is None or not origin <= fix <= now or now - fix > 120
            or bus.get("vehicle_status") in ("no_signal", "offline", "unavailable")
            or any(bus.get(k) for k in ("data_stale", "snapshot_stale", "is_stale",
                                       "gps_route_anomaly", "possible_diversion"))
            or bus.get("route_match_status") == "off_route"
            or stop in (bus.get("last_passed_stop"), bus.get("last_stop"))):
        return False
    for key in ("route_id", "route_path_id"):
        if prior.get(key) and bus.get(key) and prior[key] != bus[key]:
            return False
    speed = number(bus.get("speed"))
    heading = number(bus.get("gps_heading"))
    old = number(prior.get("gps_heading"))
    if speed is not None and speed >= 3 and heading is not None and old is not None:
        if 0 <= heading <= 360 and 0 <= old <= 360 and abs((heading-old+180) % 360-180) >= 135:
            return False
    anchor, here = position(prior), position(bus)
    if bus.get("route_source") == "stationary_gps" and not (anchor and here):
        return False
    if crossed_stop(prior, anchor, here):
        return False
    if now - origin <= 120:
        return True
    # Only repeated fresh stopped fixes within 35 m of the original estimate
    # can bridge a longer signal wait. Never advance the original timestamp.
    return (now - origin <= 300 and speed is not None and 0 <= speed < 3
            and bus.get("speed_valid") is not False and anchor is not None and here is not None
            and calculate_distance(*anchor, *here) <= .035)
