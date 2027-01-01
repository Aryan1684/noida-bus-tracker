"""Short-range fallback when the next stop is known before route enrichment."""
import math
from statistics import median

from services.direction_service import ROUTES, LANDMARKS, calculate_bearing, calculate_bearing_difference
from services.gps_timestamp import parse_gps_timestamp
from utils.distance import calculate_distance


def remaining_road(here, stop, heading, assigned):
    """Project onto an incoming road ending at this platform, including bends."""
    if heading is None or not 0 <= float(heading) < 360:
        return None
    matches = []
    for route in ROUTES:
        if assigned and assigned != route["id"]:
            continue
        for leg in route.get("road_legs") or []:
            if not leg or abs(leg[-1][1]-stop[0])>.0004 or abs(leg[-1][0]-stop[1])>.0004:
                continue
            total = 0
            best = None
            for i in range(len(leg)-1,0,-1):
                x, y = leg[i-1]
                dx, dy = (leg[i][0]-x)*98, (leg[i][1]-y)*111
                length = math.hypot(dx,dy)
                if not length:
                    continue
                u,v = (here[1]-x)*98, (here[0]-y)*111
                t = min(1,max(0,(u*dx+v*dy)/(length*length)))
                offset = math.hypot(u-t*dx,v-t*dy)
                bearing = math.degrees(math.atan2(dx,dy)) % 360
                if (offset<.08 and (not best or offset<best[0])
                        and calculate_bearing_difference(bearing,float(heading))<65):
                    best = offset,total+(1-t)*length
                total += length
            if best:
                matches.append(best[1])
    if matches and max(matches)-min(matches)<.25:
        return median(matches)
    return None


def with_approach_eta(bus, now):
    """Use several independent fixes approaching the named stop, never a timetable."""
    if (bus.get("eta_status") in ("estimated", "arriving")
            or bus.get("vehicle_status") in ("stationary", "no_signal", "offline")
            or bus.get("movement_status") == "stationary" or bus.get("speed_valid") is False
            or bus.get("gps_freshness") in ("stale", "unknown")
            or bus.get("route_match_status") == "off_route"
            or any(bus.get(k) for k in ("is_stale", "snapshot_stale", "data_stale",
                                        "gps_anomaly", "possible_diversion", "gps_route_anomaly"))):
        return bus
    try:
        name = bus.get("likely_next_stop") or bus.get("likely_towards")
        stop = LANDMARKS.get(name)
        fix = parse_gps_timestamp(bus.get("gps_fix_time") or bus.get("timestamp"), now)
        if not stop or not fix or not 0 <= now-fix < 120 or float(bus.get("gps_age_seconds") or 0)>=120:
            return bus
        if bus.get("stop_source") == "previous_estimate":
            prior = bus.get("previous_route_estimate") or {}
            origin = parse_gps_timestamp(prior.get("origin_fix_time"), now)
            if not origin or not 0 <= now-origin <= 120 or prior.get("next_stop") != name:
                return bus
        if not 3 <= float(bus.get("speed") or 0) <= 95:
            return bus
        here = float(bus["latitude"]), float(bus["longitude"])
        gap = calculate_distance(*here, *stop)
        if not 0 <= gap <= 5:
            return bus
        heading = bus.get("gps_heading")
        road = remaining_road(here,stop,heading,bus.get("route_path_id"))
        if road is None and gap > .05 and heading is not None and 0 <= float(heading) < 360:
            if calculate_bearing_difference(float(heading), calculate_bearing(*here, *stop)) > 75:
                return bus

        # Estimate radial closing speed over several intervals. Break on
        # reversals, missing stretches and impossible position jumps.
        anchor, previous, distance = fix, here, gap
        rates = []
        travelled = 0.0
        history = bus.get("speed_history") or []
        for point in sorted(history, key=lambda p: p["time"], reverse=True):
            t = float(point["time"])
            if t >= anchor:
                continue
            if fix-t > 300 or anchor-t > 150:
                break
            xy = float(point["latitude"]), float(point["longitude"])
            old_gap = calculate_distance(*xy, *stop)
            step = calculate_distance(*previous, *xy)
            if (road is None and old_gap < distance-.06) or step > (anchor-t)*100/3600+.05:
                break
            travelled += step
            if fix-t >= 20:
                rates.append((travelled if road is not None else old_gap-gap)*3600/(fix-t))
            anchor, previous, distance = t, xy, old_gap
        if len(rates)<2 or fix-anchor < 60 or (travelled if road is not None else distance-gap) < .15:
            return bus
        pace = median(rates)
        if not 4 <= pace <= 95:
            return bus
        if road is not None:
            gap = road
        if gap <= .05:
            return dict(bus, eta_status="arriving", eta_minutes=0, eta_min=0, eta_max=1,
                        eta_source="approach", eta_label="Arriving at "+name)
        arrival = fix+gap*3600/pace
        if not now < arrival <= now+1800:
            return bus
        minutes = math.ceil((arrival-now)/60)
        return dict(bus, eta_status="estimated", eta_minutes=minutes,
                    eta_min=max(1,math.floor(minutes*.75)), eta_max=math.ceil(minutes*1.35),
                    eta_source="approach", eta_arrival_time=arrival, eta_distance_km=round(gap,3),
                    eta_label=f"~{minutes} min to {name}")
    except (KeyError, ValueError, TypeError, OverflowError, AttributeError):
        return bus


def with_stop_distance(bus):
    """Give the web timeline distance for named platforms missing from its map."""
    name = bus.get("likely_next_stop") or bus.get("likely_towards")
    if (not isinstance(name,str) or name not in LANDMARKS or name==bus.get("stopped_at")
            or bus.get("route_match_status")=="off_route" or bus.get("gps_anomaly")
            or bus.get("possible_diversion") or bus.get("gps_route_anomaly")):
        return bus
    try:
        here = float(bus["latitude"]), float(bus["longitude"])
        if not (-90<=here[0]<=90 and -180<=here[1]<=180):
            return bus
        gap = calculate_distance(*here,*LANDMARKS[name])
        if 0<=gap<=15:
            return dict(bus, stop_gap_km=round(gap,3))
    except (KeyError,TypeError,ValueError,OverflowError):
        pass
    return bus
