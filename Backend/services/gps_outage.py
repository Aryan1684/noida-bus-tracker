"""Observe completed collector cycles only. No extra upstream requests."""
import time
import uuid
from datetime import datetime
from zoneinfo import ZoneInfo

MESSAGE = ("⚠️ Live tracking is paused because current UPSRTC GPS data is unavailable. "
           "Bus locations and ETAs may be inaccurate. Sorry for the inconvenience! 🙏 — Aryan Rai, Developer")


def quiet_hours(now):
    return 2 <= datetime.fromtimestamp(now, ZoneInfo("Asia/Kolkata")).hour < 5


class Monitor:
    def __init__(self, transition):
        self.transition = transition
        self.previous = {}
        self.streak = 0
        self.last_advance_at = None
        self.last_advances = {}

    def observe(self, buses, sleeping=False):
        now = time.time()
        self.sample(fix_times(buses, now), sleeping, now)

    def sample(self, fixes, sleeping, now):
        # A parked bus can prove feed activity. Never count the HTTP fetch time.
        advances = {bus: stamp for bus, stamp in fixes.items()
                    if stamp > self.previous.get(bus, 0) and
                    (bus in self.previous or now - stamp <= 120)}
        usable = bool(advances)
        for bus, stamp in fixes.items():
            self.previous[bus] = max(stamp, self.previous.get(bus, 0))
        if usable:
            self.last_advance_at = now
            self.last_advances = advances
        elif (not sleeping and self.streak == 1 and self.last_advance_at is not None
              and 0 <= now - self.last_advance_at <= 90
              and any(fixes.get(bus) == stamp and -30 <= now - stamp <= 120
                      for bus, stamp in self.last_advances.items())):
            # The fallback polls every 30s but GPS may advance only every 60s.
            # A recent duplicate of the advancing fix is neutral, not a second
            # advance. Bound the grace to avoid treating a frozen feed as live.
            return
        if not usable and (sleeping or quiet_hours(now)):
            self.streak = 0
            return
        if usable:
            self.streak = min(2, max(0, self.streak) + 1)
        else:
            self.streak = max(-3, min(0, self.streak) - 1)
        if self.streak in (-3, 2):
            self.transition(self.streak < 0)


def persist(cursor, postgres, down):
    # Conditional update keeps one incident ID across concurrent collectors.
    marker = "%s" if postgres else "?"
    value = f"{int(time.time())}:{uuid.uuid4()}"
    if down:
        cursor.execute(f"UPDATE maintenance_settings SET gps_recovery=NULL, gps_outage={marker} "
                       "WHERE id=1 AND gps_outage IS NULL", (value,))
    else:
        cursor.execute(f"UPDATE maintenance_settings SET gps_outage=NULL, gps_recovery={marker} "
                       "WHERE id=1 AND gps_outage IS NOT NULL", (value,))


def overlay(state):
    if state.get("gps_outage") and not state.get("enabled"):
        state.update(enabled=True, kind="gps_outage", message=MESSAGE, expires_at=None)
    return state


def bulletin(state):
    if state.get("gps_outage") and state.get("kind") == "gps_outage":
        return state["gps_outage"], "🚨 𝗟𝗜𝗩𝗘 𝗧𝗥𝗔𝗖𝗞𝗜𝗡𝗚 𝗨𝗡𝗔𝗩𝗔𝗜𝗟𝗔𝗕𝗟𝗘", MESSAGE
    if state.get("gps_recovery") and not state.get("enabled") and not state.get("gps_outage"):
        return (state["gps_recovery"], "🟢 𝗟𝗜𝗩𝗘 𝗧𝗥𝗔𝗖𝗞𝗜𝗡𝗚 𝗥𝗘𝗦𝗧𝗢𝗥𝗘𝗗",
                "UPSRTC GPS updates are back. You can track your bus live again. Thanks for your patience! 🙏")
    return None


def fix_times(rows, now):
    from services.gps_timestamp import parse_gps_timestamp
    fixes = {}
    for row in rows:
        if row.get("vehicle_status") == "no_signal":
            continue
        fix = parse_gps_timestamp(row.get("gps_fix_time") or row.get("source_timestamp")
                                  or row.get("timestamp"), now)
        bus = str(row.get("bus_id") or "").upper().strip()
        if bus and fix and fix <= now + 30:
            fixes[bus] = max(fixes.get(bus, 0), fix)
    return fixes


def worker_fix(config, backup):
    """Read the elected worker's cached fixes without requesting UPSRTC again."""
    import json
    from services.backend_role import _forward

    def read(path):
        for origin in (config[1], backup):
            if not origin:
                continue
            response = _forward("GET", path, [("fix_status", "true")], {}, origin, config[2])
            if response.status_code == 200:
                return json.loads(response.body)
            if response.status_code == 503 and not getattr(response, "processing_failure", False):
                detail = json.loads(response.body).get("detail")
                if isinstance(detail, dict) and detail.get("code") in ("expired", "empty"):
                    return {"buses": []}
            if not getattr(response, "processing_failure", False) and response.status_code not in (502, 504):
                break
        raise RuntimeError("Worker freshness unavailable")

    health = read("/api/health")
    if health.get("gps_monitor") and (health.get("snapshot_age_seconds") or 0) < 300:
        return None  # Current worker owns transitions while its collector is running.
    if health.get("snapshot_age_seconds") is not None and health["snapshot_age_seconds"] >= 300:
        return {}
    return fix_times(read("/api/buses")["buses"], time.time())


def watch_worker(config, backup, stop, sleeping, transition):
    monitor = Monitor(transition)
    while not stop.is_set():
        try:
            if sleeping():
                monitor.streak = 0
            else:
                fixes = worker_fix(config, backup)
                if fixes is None:
                    monitor.streak = 0
                else:
                    monitor.sample(fixes, False, time.time())
        except Exception as error:
            monitor.streak = 0
            print(f"GPS worker check skipped: {type(error).__name__}", flush=True)
        stop.wait(30)
