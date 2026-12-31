"""Translate older collector and saved trip labels into catalogue names."""
import re

_NAMES = {
    "free public convenience": "Jagat Farm",
    "sector 121 cng station": "Parthala",
    "sector 121 cng pump": "Parthala",
    "sector 121 / parthala corridor": "Parthala",
    "akash (yamuna expressway)": "Galgotia University",
    "airport surface parking": "Noida International Airport",
}
_PATTERN = re.compile(r"\b(?:" + "|".join(map(re.escape, _NAMES)) + r")(?!\w)", re.I)


def stop_text(value):
    return _PATTERN.sub(lambda m: _NAMES[m.group().lower()], value)


def named_stops(bus):
    # Keep shared collector rows immutable, including their nested estimates.
    result = bus
    for key, value in bus.items():
        if isinstance(value, str):
            updated = stop_text(value)
        elif key == "previous_route_estimate" and isinstance(value, dict):
            updated = named_stops(value)
        elif key == "next_stops" and isinstance(value, list):
            updated = [stop_text(s) if isinstance(s, str) else s for s in value]
        else:
            continue
        if updated != value:
            if result is bus:
                result = bus.copy()
            result[key] = updated
    return result
