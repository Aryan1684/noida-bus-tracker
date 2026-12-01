"""Bounded asynchronous database probes; never publish connection strings."""
import threading
import time
from urllib.parse import urlsplit
from services.database_config import CONFIG

_lock = threading.Lock()
_stop = threading.Event()
_worker = None
_state = {}

def storage_provider(url):
    if not url:
        return "sqlite"
    try:
        from psycopg.conninfo import conninfo_to_dict
        host = conninfo_to_dict(url).get("host", "").lower()
    except Exception:
        try:
            host = (urlsplit(url).hostname or "").lower()
        except Exception:
            host = ""
    if host.endswith((".aivencloud.com", ".aiven.io")):
        return "aiven"
    if host.endswith((".supabase.co", ".pooler.supabase.com")):
        return "supabase"
    return "postgresql"

def probe(url, kind):
    info = {"provider": storage_provider(url), "state": "not_configured", "checked_at": time.time()}
    if not url:
        return info
    try:
        import psycopg
        with psycopg.connect(url, connect_timeout=4) as conn:
            with conn.cursor() as cur:
                cur.execute("SET TRANSACTION READ ONLY")
                cur.execute("SET LOCAL statement_timeout = '3s'")
                if kind == "ml":
                    cur.execute("SELECT max(event_time) FROM public.bus_positions")
                else:
                    cur.execute("SELECT extract(epoch from max(event_time)) FROM public.analytics_events")
                stamp = cur.fetchone()[0]
                info.update(state="connected", latest_event_at=float(stamp) if stamp is not None else None)
    except Exception as exc:
        info.update(state="unavailable", error=type(exc).__name__)
    info["checked_at"] = time.time()
    return info

def database_health():
    with _lock:
        out = {k:dict(v) for k,v in _state.items()}
    for kind in ("ml","analytics"):
        entry = out.setdefault(kind, {"state":"checking","provider":storage_provider(CONFIG[kind])})
        if entry.get("checked_at") and time.time()-entry["checked_at"]>180:
            entry["state"]="stale_check"
    return out

def _run():
    while not _stop.is_set():
        result = {}
        for kind in ("ml","analytics"):
            result[kind] = probe(CONFIG[kind],kind)
            if _stop.is_set():
                return
        with _lock:
            _state.update(result)
        _stop.wait(60)

def start_database_health():
    global _worker
    if _worker and _worker.is_alive():
        return
    _stop.clear()
    _worker = threading.Thread(target=_run, name="database-health", daemon=True)
    _worker.start()

def stop_database_health():
    _stop.set()
