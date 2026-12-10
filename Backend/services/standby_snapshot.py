"""Publish a bounded last-known public GPS snapshot from a separate worker."""
import os
from datetime import datetime, timezone
from services.database_config import CONFIG
from services.gps_service import get_cached_direct_live_buses, get_direct_snapshot_status

def enabled():
    return CONFIG["cutover"] and bool(CONFIG["target"]) and os.getenv("STANDBY_SNAPSHOT_ENABLED","").lower() in {"1","true","yes"}

def publish(last_capture=None):
    status = get_direct_snapshot_status()
    capture = status.get("last_feed_check_at")
    if not capture or capture == last_capture or status["state"] != "available" or status["snapshot_age_seconds"] > 120:
        return last_capture
    buses = get_cached_direct_live_buses()
    if not buses or get_direct_snapshot_status().get("last_feed_check_at") != capture:
        return last_capture
    import psycopg
    from psycopg.types.json import Jsonb
    keys = ("bus_id","depot_name","fuel_type","latitude","longitude","speed","speed_valid","vehicle_status","timestamp","source_timestamp","gps_fix_time","gps_age_seconds","gps_freshness","source","is_stale")
    public = [{key:bus.get(key) for key in keys} for bus in buses]
    with psycopg.connect(CONFIG["target"],connect_timeout=4,options="-c statement_timeout=3000") as conn:
        with conn.cursor() as cur:
            cur.execute("""INSERT INTO public.tracker_standby_snapshot (id,captured_at,buses)
                VALUES (1,%s,%s) ON CONFLICT (id) DO UPDATE SET captured_at=EXCLUDED.captured_at,buses=EXCLUDED.buses
                WHERE tracker_standby_snapshot.captured_at < EXCLUDED.captured_at""",
                (datetime.fromtimestamp(capture,timezone.utc),Jsonb(public)))
    return capture

def run_publisher(stop_event):
    last = None
    while not stop_event.is_set():
        try:
            last = publish(last)
        except Exception as error:
            print(f"Standby snapshot publication failed: {type(error).__name__}",flush=True)
        stop_event.wait(30)
