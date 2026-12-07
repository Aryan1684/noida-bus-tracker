"""Optional authorized standby keys for MapTiler; never expose server geocoding credentials."""
import os
import threading
import time
import requests

_LOCK = threading.Lock()
_UNTIL = 0.0
_RETRY_SECONDS = 900

def enabled():
    return os.getenv("MAPTILER_STANDBY_ENABLED", "").strip().lower() in {"1", "true"}

def browser_config():
    return {"standby_browser_key": os.getenv("MAPTILER_STANDBY_BROWSER_KEY", "").strip() if enabled() else ""}

def geocode_get(url, *, params, **kwargs):
    global _UNTIL
    primary = params.get("key")
    standby = os.getenv("MAPTILER_STANDBY_SERVER_KEY", "").strip() if enabled() else ""
    if not standby or standby == primary:
        return requests.get(url, params=params, **kwargs)
    with _LOCK:
        prefer_standby = time.monotonic() < _UNTIL
    if prefer_standby:
        return requests.get(url, params={**params, "key": standby}, **kwargs)
    response = requests.get(url, params=params, **kwargs)
    if response.status_code not in (401, 403, 429) and not 500 <= response.status_code < 600:
        return response
    response.close()
    with _LOCK:
        _UNTIL = time.monotonic() + _RETRY_SECONDS
    return requests.get(url, params={**params, "key": standby}, **kwargs)
