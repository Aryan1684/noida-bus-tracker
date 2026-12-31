import math
import json
from pathlib import Path
from utils.distance import calculate_distance
from services.history_config import ROUTE_PREDICTION_SECONDS, ROUTE_PREDICTION_MINUTES

# A longer public chart must not extend the lifetime of direction evidence.
RECENT_CORRIDOR_SECONDS = 45 * 60

MIN_MOVEMENT_KM = 0.08

LANDMARKS = {
    "Sector 90": (28.5350, 77.3890),
    "Botanical Garden": (28.5641, 77.3358),
    "Golf Course": (28.5678, 77.3420),
    "Sector 37": (28.5626, 77.3402),
    "Noida City Center": (28.5745, 77.3560),
    "Hoshiyarpur": (28.5925, 77.3575),
    "Sector 51": (28.5855, 77.3608),
    "Sector 52": (28.5850, 77.3640),
    "Sector 62": (28.6280, 77.3770),
    "Gaur Chowk": (28.6150, 77.4350),
    "Kisan Chowk": (28.6050, 77.4370),
    "Chaar Murti": (28.603653, 77.425343),
    "Ek Murti": (28.600000, 77.447500),
    "Advant": (28.499307, 77.409718),
    "Surajpur Collectorate": (28.5095, 77.4770),
    "Surajpur": (28.5185, 77.4990),
    "Kasna Village": (28.4300, 77.5150),
    "Pari Chowk": (28.4652, 77.5080),
    "Pari Chowk Gol Chakkar": (28.465218, 77.510913),
    "GIMS": (28.4400, 77.5030),
    "Noida Entry Gate": (28.5680, 77.3235),
    "Sector 14A": (28.5715, 77.3185),
    "Akshardham": (28.6127, 77.2773),
    "Kaushambi": (28.6450, 77.3210),
    "Anand Vihar Bus Station": (28.6469, 77.3168),
    "Noida International Airport": (28.17556, 77.60500),
    "Noida Sector 18": (28.570843, 77.326088),
    "Okhla Bird Sanctuary": (28.55292, 77.32156),
    "HCL Gate No. 1": (28.549997, 77.332677),
    "Amity University": (28.546008, 77.337068),
    "Lotus Valley": (28.5386, 77.3445),
    "Panchsheel Balak Inter College": (28.507264, 77.390518),
    "Sector 137": (28.503141, 77.400087),
    "Sector 105": (28.527578, 77.365719),
    "Sector 163": (28.480766, 77.43899),
    "Sector 159": (28.470061, 77.451768),
    "Galgotias University": (28.36715, 77.54208),
    "Dankaur": (28.3510, 77.5540),
    "Rabupura": (28.25132, 77.6009)
}


# Route-specific waypoint names avoid moving shared stops for unrelated services.
_EK_MURTI = json.loads(Path(__file__).with_name("ek_murti_route.json").read_text(encoding="utf-8"))
_EK_POINTS = [p["name"] for p in _EK_MURTI["waypoints"]]
for _waypoint in _EK_MURTI["waypoints"]:
    _lon, _lat = _waypoint["snapped"]
    LANDMARKS[_waypoint["name"]] = (_lat, _lon)
_EK_LEGS = _EK_MURTI["legs"]

# DOWN uses its own road-routed geometry, not a reversal of the confirmed UP.
_EK_DOWN = json.loads(Path(__file__).with_name("ek_murti_down_route.json").read_text(encoding="utf-8"))
_EK_DOWN_POINTS = [p["name"] for p in _EK_DOWN["waypoints"]]
for _waypoint in _EK_DOWN["waypoints"]:
    _lon, _lat = _waypoint["snapped"]
    LANDMARKS[_waypoint["name"]] = (_lat, _lon)
_EK_DOWN_LEGS = _EK_DOWN["legs"]

_JEWAR = json.loads(Path(__file__).with_name("jewar_route.json").read_text(encoding="utf-8"))
_JEWAR_POINTS = [p["name"] for p in _JEWAR["waypoints"]]
for _waypoint in _JEWAR["waypoints"]:
    _lon, _lat = _waypoint["snapped"]
    LANDMARKS[_waypoint["name"]] = (_lat, _lon)
_JEWAR_LEGS = _JEWAR["legs"]

_JEWAR_DOWN = json.loads(Path(__file__).with_name("jewar_down_route.json").read_text(encoding="utf-8"))
_JEWAR_DOWN_POINTS = [p["name"] for p in _JEWAR_DOWN["waypoints"]]
for _waypoint in _JEWAR_DOWN["waypoints"]:
    _lon, _lat = _waypoint["snapped"]
    LANDMARKS[_waypoint["name"]] = (_lat, _lon)
_JEWAR_DOWN_LEGS = _JEWAR_DOWN["legs"]

_EXPRESSWAY = json.loads(Path(__file__).with_name("expressway_route.json").read_text(encoding="utf-8"))
_EXP_UP = _EXPRESSWAY["up"]
_EXP_DOWN = _EXPRESSWAY["down"]
for _direction in (_EXP_UP, _EXP_DOWN):
    for _waypoint in _direction["waypoints"]:
        _lon, _lat = _waypoint["snapped"]
        LANDMARKS[_waypoint["name"]] = (_lat, _lon)

_PHASE2 = json.loads(Path(__file__).with_name("phase2_route.json").read_text(encoding="utf-8"))
for _direction in (_PHASE2["up"], _PHASE2["down"]):
    for _waypoint in _direction["waypoints"]:
        _lon, _lat = _waypoint["snapped"]
        LANDMARKS[_waypoint["name"]] = (_lat, _lon)

_VIJAY = json.loads(Path(__file__).with_name("vijay_route.json").read_text(encoding="utf-8"))
for _direction in (_VIJAY["up"], _VIJAY["down"]):
    for _waypoint in _direction["waypoints"]:
        _lon, _lat = _waypoint["snapped"]
        LANDMARKS[_waypoint["name"]] = (_lat, _lon)

# New public-source route previews. Keep unknown vehicle assignments out of
# the live matcher until fleet-specific assignments are established.
_PREVIEW_CORRIDORS = {
    "R4": ("ghaziabad_route.json", "New Bus Adda Ghaziabad", "Botanical Garden"),
    "R5": ("anand_vihar_route.json", "Anand Vihar Bus Station", "Botanical Garden"),
    "N-R8": ("airport_city_centre_route.json", "Noida Airport Bus Stop (Jewar)", "Noida City Center"),
    "Y-R26": ("airport_city_centre_route.json", "Noida Airport Bus Stop (Jewar)", "Noida City Center"),
}
_PREVIEW_ROUTES = []
for _id, (_file, _end, _start) in _PREVIEW_CORRIDORS.items():
    _geometry = json.loads(Path(__file__).with_name(_file).read_text(encoding="utf-8"))
    for _direction, _terminal in (("up", _end), ("down", _start)):
        _d = _geometry[_direction]
        for _waypoint in _d["waypoints"]:
            _lon, _lat = _waypoint["snapped"]
            LANDMARKS[_waypoint["name"]] = (_lat, _lon)
        _PREVIEW_ROUTES.append({
            "id": _id + ("-OUT" if _direction == "up" else "-RETURN"),
            "catalog_id": _id,
            "name": f"{_start} ↔ {_end}",
            "points": [p["name"] for p in _d["waypoints"]],
            "road_legs": _d["legs"],
            "terminal": _terminal,
            "alignment_unverified": True,
            "buses": set(),
        })

R01_BUSES = {
    "UP80KT3702", "UP80KT4582", "UP70PT6077", "UP70PT6268",
    "UP80LT4113", "UP80LT4117", "UP80LT4126",
    "UP80KT3630", "UP80KT3703", "UP70PT6330",
    "UP80LT4114", "UP80LT4120"
}

GR01_BUSES = {
    "UP14ST3546", "UP14TT1668",
    "UP14TT1667", "UP14TT1671",
    "UP14TT1679", "UP14TT1680"
}

ROUTES = _PREVIEW_ROUTES + [
    {
        "id": "VIJAY-NAGAR-OUT",
        "catalog_id": "Via Vijay Nagar",
        "name": "UP: Botanical Garden → Pari Chowk via Vijay Nagar",
        "points": [p["name"] for p in _VIJAY["up"]["waypoints"]],
        "road_legs": _VIJAY["up"]["legs"],
        "terminal": "Pari Chowk Gol Chakkar",
        "alignment_unverified": True,
        "buses": R01_BUSES | GR01_BUSES
    },
    {
        "id": "VIJAY-NAGAR-RETURN",
        "catalog_id": "Via Vijay Nagar",
        "name": "DOWN: Pari Chowk → Botanical Garden via Vijay Nagar",
        "points": [p["name"] for p in _VIJAY["down"]["waypoints"]],
        "road_legs": _VIJAY["down"]["legs"],
        "terminal": "Botanical Garden",
        "alignment_unverified": True,
        "buses": R01_BUSES | GR01_BUSES
    },
    {
        "id": "N-R03-PHASE2-OUT",
        "catalog_id": "R3",
        "name": "UP: Botanical Garden → Pari Chowk via Phase 2",
        "points": [p["name"] for p in _PHASE2["up"]["waypoints"]],
        "road_legs": _PHASE2["up"]["legs"],
        "terminal": "Pari Chowk Gol Chakkar",
        "alignment_unverified": True,
        "buses": R01_BUSES
    },
    {
        "id": "N-R03-PHASE2-RETURN",
        "catalog_id": "R3",
        "name": "DOWN: Pari Chowk → Botanical Garden via Phase 2",
        "points": [p["name"] for p in _PHASE2["down"]["waypoints"]],
        "road_legs": _PHASE2["down"]["legs"],
        "terminal": "Botanical Garden",
        "alignment_unverified": True,
        "buses": R01_BUSES
    },
    {
        "id": "N-R01-BOTANICAL-OUT",
        "catalog_id": "R1",
        "name": "UP: Botanical Garden → Kasna Village via Ek Murti",
        "unverified_from_leg": _EK_MURTI["confirmed_prefix_waypoints"] - 1,
        "points": _EK_POINTS,
        "road_legs": _EK_LEGS,
        "buses": R01_BUSES
    },
    {
        "id": "N-R01-KASNA-RETURN",
        "catalog_id": "R1",
        "name": "DOWN: Kasna → Botanical Garden via D-Mart, Ek Murti and Parthala",
        "points": _EK_DOWN_POINTS,
        "road_legs": _EK_DOWN_LEGS,
        "alignment_unverified": True,
        "buses": R01_BUSES
    },
    {
        "id": "N-R01-PARI-RETURN",
        "catalog_id": "R1",
        "name": "DOWN: P3 Gol Chakkar → Botanical Garden via Ek Murti",
        "points": _EK_DOWN_POINTS[1:],
        "road_legs": _EK_DOWN_LEGS[1:],
        "alignment_unverified": True,
        "buses": R01_BUSES
    },
    {
        "id": "GR01-OUT",
        "catalog_id": "GR01",
        "name": "Sector 90 ↔ Botanical ↔ Chaar Murti ↔ Surajpur ↔ Kasna Village",
        "points": [
            "Sector 90",
            "Botanical Garden",
            "Chaar Murti",
            "Surajpur",
            "Kasna Village"
        ],
        "buses": GR01_BUSES
    },
    {
        "id": "GR01-RETURN",
        "catalog_id": "GR01",
        "name": "Kasna Village ↔ Surajpur ↔ Chaar Murti ↔ Botanical ↔ Sector 90",
        "points": [
            "Kasna Village",
            "Surajpur",
            "Chaar Murti",
            "Botanical Garden",
            "Sector 90"
        ],
        "buses": GR01_BUSES
    },
    {
        "id": "GR01-LOOP",
        "catalog_id": "GR01",
        "name": "Botanical ↔ Chaar Murti ↔ Surajpur ↔ Kasna Village",
        "points": [
            "Botanical Garden",
            "Chaar Murti",
            "Surajpur",
            "Kasna Village"
        ],
        "buses": GR01_BUSES
    },
    {
        "id": "GR01-LOOP-RETURN",
        "catalog_id": "GR01",
        "name": "Kasna Village ↔ Surajpur ↔ Chaar Murti ↔ Botanical",
        "points": [
            "Kasna Village",
            "Surajpur",
            "Chaar Murti",
            "Botanical Garden"
        ],
        "buses": GR01_BUSES
    },
    {
        "id": "N-R02-ADVANT-OUT",
        "catalog_id": "Expressway",
        "name": "UP: Botanical Garden → Pari Chowk via Expressway",
        "points": [p["name"] for p in _EXP_UP["waypoints"]],
        "road_legs": _EXP_UP["legs"],
        "terminal": "Pari Chowk Gol Chakkar",
        "alignment_unverified": True,
        "buses": R01_BUSES
    },
    {
        "id": "N-R02-ADVANT-RETURN",
        "catalog_id": "Expressway",
        "name": "DOWN: Pari Chowk → Botanical Garden via Expressway",
        "points": [p["name"] for p in _EXP_DOWN["waypoints"]],
        "road_legs": _EXP_DOWN["legs"],
        "terminal": "Botanical Garden",
        "alignment_unverified": True,
        "buses": R01_BUSES
    },
    {
        "id": "R2-JEWAR-OUT",
        "catalog_id": "R2",
        "name": "UP: Botanical Garden → Jewar Airport via Chaar Murti and Yamuna Expressway",
        "points": _JEWAR_POINTS,
        "road_legs": _JEWAR_LEGS,
        "terminal": "Noida Airport Bus Stop (Jewar)",
        "alignment_unverified": True,
        "buses": GR01_BUSES
    },
    {
        "id": "R2-JEWAR-RETURN",
        "catalog_id": "R2",
        "name": "DOWN: Jewar Airport → Botanical Garden via Yamuna Expressway and Chaar Murti",
        "alignment_unverified": True,
        "points": _JEWAR_DOWN_POINTS,
        "road_legs": _JEWAR_DOWN_LEGS,
        "terminal": "Botanical Garden",
        "buses": GR01_BUSES
    }
]

def display_route_stop(name, route_id=None):
    """Normalize display labels without changing directional matching coordinates."""
    if name is None:
        return None
    if name.startswith("Pari Chowk"):
        return "Pari Chowk Gol Chakkar"
    direction = "DOWN" if "RETURN" in (route_id or "") else "UP"
    if "Chaar Murti" in name or name.startswith("Sulabh Shauchalay"):
        return "Chaar Murti / Gaur Chowk — " + direction
    for base in ("Ek Murti Chowk", "Surajpur Gol Chakkar", "LG Gol Chakkar", "P3 Gol Chakkar"):
        if name.startswith(base):
            return base + " — " + direction
    if name == "Gaur Chowk (Vijay UP)" or name == "Gaur Chowk (Vijay DOWN)":
        return "Taj Highway approach (Gaur City 2)"
    return name

def calculate_bearing(lat1, lon1, lat2, lon2):
    lat1 = math.radians(lat1)
    lat2 = math.radians(lat2)
    delta_lon = math.radians(lon2 - lon1)

    y = math.sin(delta_lon) * math.cos(lat2)
    x = (
        math.cos(lat1) * math.sin(lat2)
        - math.sin(lat1) * math.cos(lat2) * math.cos(delta_lon)
        * 0 + math.sin(lat1) * math.cos(lat2) * math.cos(delta_lon) * -1
    )
    x = (
        math.cos(lat1) * math.sin(lat2)
        - math.sin(lat1) * math.cos(lat2) * math.cos(delta_lon)
    )
    return (math.degrees(math.atan2(y, x)) + 360) % 360

def calculate_bearing_difference(a, b):
    difference = abs(a - b)
    return 360 - difference if difference > 180 else difference

def get_direction_name(bearing):
    directions = [
        "North", "North-East", "East", "South-East",
        "South", "South-West", "West", "North-West"
    ]
    return directions[int((bearing + 22.5) // 45) % 8]

def route_applies(bus_id, route):
    return bus_id in route["buses"]

def _single_leg(route, index):
    result = {"points": route["points"][index:index + 2]}
    if route.get("road_legs"):
        result["road_legs"] = route["road_legs"][index:index + 1]
    return result


def nearest_segment(latitude, longitude, route):
    best = None
    latitude_scale = 111.32
    longitude_scale = 111.32 * math.cos(math.radians(latitude))

    for index in range(len(route["points"]) - 1):
        a_name = route["points"][index]
        b_name = route["points"][index + 1]

        legs = route.get("road_legs")
        coordinates = [(lat, lon) for lon, lat in legs[index]] if legs else [LANDMARKS[a_name], LANDMARKS[b_name]]
        for a, b in zip(coordinates, coordinates[1:]):
            ax = (a[1] - longitude) * longitude_scale
            ay = (a[0] - latitude) * latitude_scale
            bx = (b[1] - longitude) * longitude_scale
            by = (b[0] - latitude) * latitude_scale
            dx, dy = bx - ax, by - ay
            segment_length_sq = dx * dx + dy * dy
            projection = max(0.0, min(1.0, -(ax * dx + ay * dy) / segment_length_sq)) if segment_length_sq else 0.0
            segment_distance = math.hypot(ax + projection * dx, ay + projection * dy)
            if best is None or segment_distance < best["distance"]:
                best = {
                    "index": index, "from": a_name, "to": b_name,
                    "distance": segment_distance, "projection": projection,
                    "bearing": calculate_bearing(a[0], a[1], b[0], b[1])
                }

    return best

def _history_movement_bearing(history):
    if len(history) < 2:
        return None

    for index in range(len(history) - 1, 0, -1):
        previous = history[index - 1]
        current = history[index]
        distance_km = calculate_distance(
            previous["latitude"],
            previous["longitude"],
            current["latitude"],
            current["longitude"],
        )

        if distance_km >= 0.03:
            return calculate_bearing(
                previous["latitude"],
                previous["longitude"],
                current["latitude"],
                current["longitude"],
            )

    first = history[0]
    last = history[-1]
    distance_km = calculate_distance(
        first["latitude"],
        first["longitude"],
        last["latitude"],
        last["longitude"],
    )

    if distance_km < 0.03:
        return None

    return calculate_bearing(
        first["latitude"],
        first["longitude"],
        last["latitude"],
        last["longitude"],
    )


def _route_context(history):
    """Bounded independent road-family evidence across the last four hours.

    Use at most one moving fix per five-minute bucket. Older observations
    contribute weakly; recent exclusive matches outweigh earlier trips.
    Never infer a direction from the historical family vote.
    """
    from services.route_observations import catalogue, distances
    if not history:
        return {}, {}
    end = history[-1]["time"]
    buckets = {}
    for point in history:
        age = end - point["time"]
        if 0 <= age <= ROUTE_PREDICTION_SECONDS and _safe_speed(point.get("speed")) >= 3:
            buckets[int(age // 300)] = point if int(age // 300) not in buckets or point["time"] > buckets[int(age // 300)]["time"] else buckets[int(age // 300)]
    if not buckets:
        return {}, {}
    _, index, _ = catalogue()
    weights, recent = {}, {}
    total = 0.0
    for point in buckets.values():
        age = end - point["time"]
        weight = 2 ** (-age / 2700.0)
        total += weight
        ranked = sorted((distance, family, provisional) for family, (distance, provisional) in distances(point["latitude"], point["longitude"], index).items())
        if not ranked or ranked[0][0] > 100 or (len(ranked) > 1 and ranked[1][0] - ranked[0][0] < 60):
            continue
        _, family, provisional = ranked[0]
        weights[family] = weights.get(family, 0.0) + weight * (0.65 if provisional else 1.0)
        if age <= RECENT_CORRIDOR_SECONDS and not provisional:
            recent[family] = recent.get(family, 0) + 1
    return ({family: value / total for family, value in weights.items()} if total else {}), recent


def _recent_motion_history(history):
    """Current heading must not use disconnected fixes or an earlier trip."""
    if not history:
        return []
    last = history[-1]["time"]
    recent = [history[-1]]
    for point in reversed(history[:-1]):
        if last - point["time"] > 900 or recent[-1]["time"] - point["time"] > 180:
            break
        recent.append(point)
    return list(reversed(recent))


def get_route_prediction(bus_id, latitude, longitude, bearing, previous_bearing=None, history_points=None):
    candidates = []
    context, recent_support = _route_context(history_points)
    from services.route_observations import preference
    preferred, bonus = preference(bus_id)
    if any(family != preferred and count for family, count in recent_support.items()):
        preferred, bonus = None, 0.0
    current_history = _recent_motion_history(list(history_points or []))

    for route in ROUTES:
        listed = route_applies(bus_id, route)
        historical = preferred == route["catalog_id"] and bonus > 0
        if not listed and not historical:
            continue

        route_points = route["points"]
        route_bearings = []

        for index in range(len(route_points) - 1):
            a = LANDMARKS[route_points[index]]
            b = LANDMARKS[route_points[index + 1]]
            route_bearings.append(
                calculate_bearing(a[0], a[1], b[0], b[1])
            )

        history_indices = []

        if history_points:
            recent_points = current_history[-10:]

            for point in recent_points:
                best_index = None
                best_distance = None

                for candidate_index in range(len(route_points) - 1):
                    candidate_segment = nearest_segment(
                        point["latitude"],
                        point["longitude"],
                        _single_leg(route, candidate_index),
                    )

                    if (
                        best_distance is None
                        or candidate_segment["distance"] < best_distance
                    ):
                        best_distance = candidate_segment["distance"]
                        best_index = candidate_index

                if best_index is not None and best_distance <= 5.0:
                    history_indices.append(best_index)

        latest_history_index = history_indices[-1] if history_indices else None
        forward_steps = 0
        backward_steps = 0

        for previous_index, current_index in zip(history_indices, history_indices[1:]):
            delta = current_index - previous_index
            if delta > 0:
                forward_steps += delta
            elif delta < 0:
                backward_steps += abs(delta)

        for segment_index in range(len(route_points) - 1):
            segment = nearest_segment(
                latitude,
                longitude,
                _single_leg(route, segment_index),
            )

            if not segment or segment["distance"] > 4.0:
                continue

            segment["index"] = segment_index
            segment["from"] = route_points[segment_index]
            segment["to"] = route_points[segment_index + 1]

            segment_bearing = segment.get("bearing", route_bearings[segment_index])
            difference = calculate_bearing_difference(
                bearing,
                segment_bearing
            )

            score = segment["distance"] * 12 + difference / 5

            if latest_history_index is not None:
                score += min(12.0, abs(segment_index - latest_history_index) * 1.5)

            if backward_steps:
                score += min(12.0, backward_steps * 2.0)

            if forward_steps and segment_index >= (latest_history_index or 0):
                score -= min(4.0, forward_steps * 0.15)

            if previous_bearing is not None:
                turn_change = calculate_bearing_difference(
                    previous_bearing,
                    segment_bearing
                )
                score += min(turn_change, 90) / 25

            # Context is a small tie-breaker, never a replacement for current
            # road proximity and heading. Old-only evidence cannot resolve a
            # genuinely ambiguous terminal.
            base_score = score
            if difference <= 55 and segment["distance"] <= 0.3:
                score -= min(3.0, 3.0 * context.get(route["catalog_id"], 0.0))
            supported = (historical and difference <= 30 and segment["distance"] <= 0.12
                         and not route.get("alignment_unverified")
                         and segment_index < route.get("unverified_from_leg", len(route_points)))
            # Outside the fleet list, require independent recent live evidence too.
            if not listed and not (supported and recent_support.get(preferred, 0) >= 2):
                continue
            adjustment = bonus if supported else 0.0
            candidates.append((score - adjustment, route, segment, difference, base_score, adjustment))

    if not candidates:
        return None

    candidates.sort(key=lambda item: item[0])
    best_score, best_route, segment, difference, best_base_score, applied_bonus = candidates[0]

    if difference > 90 or segment["distance"] > 4.0:
        return None

    if difference <= 30 and segment["distance"] <= 1.0:
        confidence = "High"
    elif difference <= 55 and segment["distance"] <= 2.0:
        confidence = "Medium"
    else:
        confidence = "Low"

    previous_stop = display_route_stop(segment["from"], best_route["id"])
    next_stop = display_route_stop(segment["to"], best_route["id"])
    route_stops = best_route["points"]
    terminal_stop = display_route_stop(best_route.get("terminal", route_stops[-1]), best_route["id"])
    destination_ambiguous = any(
        display_route_stop(candidate_route.get("terminal", candidate_route["points"][-1]), candidate_route["id"]) != terminal_stop
        and (score + candidate_bonus - best_score - applied_bonus <= 2.5 or (candidate_base_score - best_base_score <= 2.5 and recent_support.get(best_route['catalog_id'], 0) < 2))
        and candidate_difference <= 35
        and difference <= 35
        for score, candidate_route, candidate_segment, candidate_difference, candidate_base_score, candidate_bonus in candidates[1:]
    )
    if best_route.get("alignment_unverified") or segment["index"] >= best_route.get("unverified_from_leg", len(route_stops)):
        confidence = "Low"
    if destination_ambiguous:
        confidence = "Low"
        terminal_stop = None
    route_name = "Shared corridor; destination not yet confirmed" if destination_ambiguous else best_route["name"]

    return {
        "route_id": best_route["catalog_id"],
        "route_path_id": best_route["id"],
        "route_segment_from": previous_stop,
        "route_segment_to": next_stop,
        "last_passed_stop": previous_stop,
        "last_stop": previous_stop,
        "likely_next_stop": next_stop,
        "likely_towards": next_stop,
        "likely_destination": terminal_stop,
        "destination_confidence": "Unknown" if destination_ambiguous else confidence,
        "last_stop_confidence": confidence,
        "route": route_name,
        "route_confidence": confidence,
        "route_distance_km": round(segment["distance"], 2),
        "route_context_window_minutes": ROUTE_PREDICTION_MINUTES,
        "route_history_bonus": applied_bonus,
        "route_context_support": round(context.get(best_route["catalog_id"], 0.0), 3),
        "route_context_recent_matches": recent_support.get(best_route["catalog_id"], 0),
    }


def _corridor_stop(history, bearing):
    """Match recent moving fixes to roads, even without a bus assignment.

    A shared road can establish a stop without establishing the destination.
    Only the current heading selects the direction, never an earlier trip.
    """
    from services.route_observations import catalogue, distances
    last = history[-1]
    _, index, _ = catalogue()
    nearby = distances(last["latitude"], last["longitude"], index)
    support = {family: 0 for family, (meters, _) in nearby.items() if meters <= 100}
    if not support:
        return None
    # Across GPS gaps only vote for road families, never infer travel direction.
    sampled = last
    for point in reversed(history[:-1]):
        if last["time"] - point["time"] > RECENT_CORRIDOR_SECONDS:
            break
        if sampled["time"] - point["time"] < 60 or _safe_speed(point.get("speed")) < 3:
            continue
        if calculate_distance(point["latitude"], point["longitude"],
                              sampled["latitude"], sampled["longitude"]) < 0.05:
            continue
        sampled = point
        for family, (meters, _) in distances(point["latitude"], point["longitude"], index).items():
            if family in support and meters <= 100:
                support[family] += 1

    best = max(support.values())
    if best < 2:
        return None
    stops = []
    for route in ROUTES:
        if not route.get("road_legs") or support.get(route["catalog_id"], 0) < max(2, best - 1):
            continue
        segment = nearest_segment(last["latitude"], last["longitude"], route)
        if (segment and segment["distance"] <= 0.1
                and calculate_bearing_difference(bearing, segment["bearing"]) <= 35):
            stops.append(segment["to"])
    if not stops or any(calculate_distance(*LANDMARKS[stops[0]], *LANDMARKS[name]) > 0.05
                        for name in stops[1:]):
        return None
    # Several routes use distinct suffixes for the same physical stop.
    return display_route_stop(min(stops, key=len))


def _infer_nearest_destination(latitude, longitude, bearing, history_points=None):
    candidates = []

    for name, (target_latitude, target_longitude) in LANDMARKS.items():
        distance_km = calculate_distance(
            latitude,
            longitude,
            target_latitude,
            target_longitude
        )

        if distance_km < 0.20 or distance_km > 15.0:
            continue

        target_bearing = calculate_bearing(
            latitude,
            longitude,
            target_latitude,
            target_longitude
        )

        difference = calculate_bearing_difference(
            bearing,
            target_bearing
        )

        if difference > 75:
            continue

        score = distance_km + (difference / 20.0)

        if history_points:
            recent_points = list(history_points)[-6:]
            aligned = 0

            for point in recent_points:
                point_distance = calculate_distance(
                    latitude,
                    longitude,
                    point["latitude"],
                    point["longitude"]
                )

                if point_distance < 0.20:
                    continue

                historical_bearing = calculate_bearing(
                    latitude,
                    longitude,
                    point["latitude"],
                    point["longitude"]
                )

                if calculate_bearing_difference(
                    historical_bearing,
                    target_bearing
                ) <= 60:
                    aligned += 1

            score -= min(1.5, aligned * 0.25)

        candidates.append(
            (score, name, distance_km, difference)
        )

    if not candidates:
        return None

    candidates.sort(key=lambda item: item[0])
    _, destination, distance_km, difference = candidates[0]

    if difference <= 30 and distance_km <= 8:
        confidence = "High"
    elif difference <= 50 and distance_km <= 12:
        confidence = "Medium"
    else:
        confidence = "Low"

    return {
        "likely_towards": destination,
        "likely_destination": None,
        "last_stop": None,
        "last_stop_confidence": None,
        "route": "Towards " + destination,
        "route_id": None,
        "route_path_id": None,
        "route_confidence": confidence,
        "route_distance_km": round(distance_km, 2)
    }


def _safe_speed(value):
    try:
        speed = float(value)
        return speed if math.isfinite(speed) else 0.0
    except (TypeError, ValueError):
        return 0.0


def moving_packet_heading(bus, min_speed=3):
    """Compass degrees from a recent moving GPS fix; zero is due north."""
    if bus.get("is_stale") or bus.get("data_stale") or bus.get("snapshot_stale"):
        return None
    status = str(bus.get("vehicle_status") or "").lower().replace("-", "_").replace(" ", "_")
    if status in {"stationary", "no_signal", "nosignal", "offline", "unavailable"} or _safe_speed(bus.get("speed")) < min_speed:
        return None
    value = bus.get("gps_heading")
    if isinstance(value, bool):
        return None
    try:
        heading = float(value)
        age = float(bus.get("gps_age_seconds")) + float(bus.get("snapshot_age_seconds", 0))
    except (TypeError, ValueError):
        return None
    return heading % 360 if 0 <= heading <= 360 and 0 <= age <= 120 else None


def update_bus_history(bus, history_points=None):
    bus_id = bus.get("bus_id")

    if not bus_id:
        return None

    history = sorted(history_points or [], key=lambda p: p["time"])
    if history:
        cutoff = history[-1]["time"] - ROUTE_PREDICTION_SECONDS
        history = [p for p in history if p["time"] >= cutoff]
    motion_history = _recent_motion_history(history)

    packet_heading = moving_packet_heading(bus)
    if history and (history[-1]["latitude"], history[-1]["longitude"]) != (bus.get("latitude"), bus.get("longitude")):
        packet_heading = None
    if not history or (len(history) < 2 and packet_heading is None):
        return {
            "direction": None,
            "heading": None,
            "likely_towards": None,
            "route": None,
            "route_id": None,
            "route_confidence": None,
            "route_distance_km": None,
            "movement_km": 0,
            "history_minutes": 0,
            "movement_status": "unknown"
        }

    first = history[0]
    last = history[-1]

    movement_km = calculate_distance(
        first["latitude"],
        first["longitude"],
        last["latitude"],
        last["longitude"]
    )

    history_minutes = (last["time"] - first["time"]) / 60
    current_speed = _safe_speed(bus.get("speed"))
    current_status = str(bus.get("vehicle_status") or "").strip().lower()

    previous_fix = motion_history[-2] if len(motion_history) >= 2 else last
    recent_distance_km = calculate_distance(
        previous_fix["latitude"],
        previous_fix["longitude"],
        history[-1]["latitude"],
        history[-1]["longitude"],
    )
    recent_interval_seconds = max(1.0, history[-1]["time"] - previous_fix["time"])
    recent_implied_speed = recent_distance_km / (recent_interval_seconds / 3600.0)
    movement_evidence = (
        current_speed >= 3
        or recent_distance_km >= 0.03
        or recent_implied_speed >= 3
    )

    bearing = packet_heading if packet_heading is not None else _history_movement_bearing(motion_history)
    if current_status in {'stationary', 'no_signal', 'offline', 'unavailable'} or bus.get('data_stale') or bus.get('is_stale') or bus.get('snapshot_stale'):
        movement_evidence = False
        bearing = None

    if not movement_evidence and (current_status == "stationary" or current_speed < 3):
        return {
            "direction": get_direction_name(bearing) if bearing is not None else "Stationary",
            "heading": round(bearing, 1) if bearing is not None else None,
            "likely_towards": None,
            "route": None,
            "route_id": None,
            "route_confidence": None,
            "route_distance_km": None,
            "movement_km": round(movement_km, 2),
            "history_minutes": round(history_minutes, 1),
            "movement_status": "stationary"
        }

    if not movement_evidence:
        return {
            "direction": None,
            "heading": None,
            "likely_towards": None,
            "route": None,
            "route_confidence": None,
            "route_distance_km": None,
            "movement_km": round(movement_km, 2),
            "history_minutes": round(history_minutes, 1),
            "movement_status": "stationary"
        }

    if bearing is None:
        return {
            "direction": None,
            "heading": None,
            "likely_towards": None,
            "route": None,
            "route_id": None,
            "route_confidence": None,
            "route_distance_km": None,
            "movement_km": round(movement_km, 2),
            "history_minutes": round(history_minutes, 1),
            "movement_status": "unknown"
        }

    previous_bearing = None

    if len(motion_history) >= 3:
        previous = motion_history[-3]
        middle = motion_history[-2]
        previous_bearing = calculate_bearing(
            previous["latitude"],
            previous["longitude"],
            middle["latitude"],
            middle["longitude"]
        )

    prediction = get_route_prediction(
        bus_id,
        last["latitude"],
        last["longitude"],
        bearing,
        previous_bearing,
        history
    )

    # A noisy packet at a bend can miss the road. Retry with recent travel,
    # never with the end-to-end bearing of an earlier trip.
    if packet_heading is not None and (not prediction or prediction["route_confidence"] == "Low"):
        travel = _history_movement_bearing(motion_history)
        if travel is not None and 10 < calculate_bearing_difference(travel, bearing) < 90:
            alternative = get_route_prediction(bus_id, last["latitude"], last["longitude"],
                                               travel, previous_bearing, history)
            if alternative and alternative["route_confidence"] in ("High", "Medium"):
                prediction = alternative
                bearing, packet_heading = travel, None

    result = {
        "direction": get_direction_name(bearing),
        "heading": round(bearing, 1) % 360,
        "heading_source": "gps_packet" if packet_heading is not None else "position_history",
        "likely_towards": None,
        "route": None,
        "route_id": None,
        "route_confidence": None,
        "route_distance_km": None,
        "movement_km": round(movement_km, 2),
        "history_minutes": round(history_minutes, 1),
        "movement_status": "moving"
    }

    if (not prediction or prediction["route_confidence"] == "Low") and len(history) >= 3:
        stop = _corridor_stop(history, bearing)
        if stop:
            result.update(likely_next_stop=stop, likely_towards=stop, route_confidence="Low",
                          stop_source="corridor_history", likely_destination=None,
                          destination_confidence="Unknown", route_id=None, route_path_id=None,
                          route="Shared corridor", last_stop=None, last_passed_stop=None)

    if prediction and not result.get("stop_source"):
        result.update(prediction)

    if len(history) >= 2 and not result.get("likely_towards"):
        destination_prediction = _infer_nearest_destination(
            last["latitude"],
            last["longitude"],
            bearing,
            motion_history
        )
        if destination_prediction:
            result.update(destination_prediction)

    return result
