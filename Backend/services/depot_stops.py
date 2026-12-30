"""Depot hints based on sustained parking, independent of fleet ownership."""
from services.stop_continuity import number, position
from utils.distance import calculate_distance

# Approximate user-supplied pins, not surveyed boundaries. Only Greater
# Noida overlaps a recorded parking cluster. Keep all matches tentative.
DEPOTS = {
    "Sector 90 Depot": (28.5333, 77.3833, .075),
    "Greater Noida Depot": (28.4464, 77.5442, .100),
    "Noida City Centre Depot": (28.5355, 77.3910, .075),
}


def parked_depot(here, fix, history):
    if not isinstance(history, list):
        return None
    for name, (lat, lon, radius) in DEPOTS.items():
        if calculate_distance(*here, lat, lon) > radius:
            continue
        last = fix
        for sample in reversed(history):
            if not isinstance(sample, dict):
                break
            stamp = number(sample.get("time"))
            if stamp is None or stamp > last:
                break
            point = position(sample)
            if (last - stamp > 180 or not point or number(sample.get("speed")) != 0
                    or sample.get("speed_valid") is False
                    or calculate_distance(*point, lat, lon) > radius
                    or calculate_distance(*point, *here) > .035):
                break
            if fix - stamp >= 300:
                return name
            last = stamp
    return None
