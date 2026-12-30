"""Depot hints based on sustained parking, independent of fleet ownership."""
from services.stop_continuity import number, position
from utils.distance import calculate_distance

# Provisional centres from clusters of parked buses, not surveyed boundaries.
# Never substitute the City Centre passenger terminus for its depot.
DEPOTS = {
    "Sector 90 Depot": (28.5149, 77.40855, .115),
    "Greater Noida Depot": (28.44606, 77.54434, .055),
    "Noida City Centre Depot": None,
}


def parked_depot(here, fix, history):
    if not isinstance(history, list):
        return None
    for name, zone in DEPOTS.items():
        if not zone:
            continue
        lat, lon, radius = zone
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
