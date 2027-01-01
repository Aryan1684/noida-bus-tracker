"""Observe completed collector cycles only. No extra upstream requests."""
import time
import uuid

MESSAGE = ("⚠️ Live tracking is paused because current UPSRTC GPS data is unavailable. "
           "Bus locations and ETAs may be inaccurate. Sorry for the inconvenience! 🙏 — Aryan Rai, Developer")


class Monitor:
    def __init__(self, transition):
        self.transition = transition
        self.streak = 0

    def observe(self, buses, sleeping=False):
        if sleeping:
            self.streak = 0
            return
        usable = any(bus.get("gps_freshness") in ("fresh", "delayed")
                     and bus.get("vehicle_status") != "no_signal" for bus in buses)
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


def newest_fix(rows, now):
    from services.gps_timestamp import parse_gps_timestamp
    newest = 0
    for row in rows:
        if row.get("vehicle_status") == "no_signal":
            continue
        fix = parse_gps_timestamp(row.get("gps_fix_time") or row.get("source_timestamp")
                                  or row.get("timestamp"), now)
        if fix and fix <= now + 30:
            newest = max(newest, fix)
    return newest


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
    if "newest_gps_fix" in health:
        return health["newest_gps_fix"]
    # Older workers do not expose a fix timestamp during rolling deployments.
    return newest_fix(read("/api/buses")["buses"], time.time())


def watch_worker(config, backup, stop, sleeping, transition):
    monitor = Monitor(transition)
    last_good = 0
    while not stop.is_set():
        try:
            if sleeping():
                monitor.observe([], sleeping=True)
                last_good = 0
            else:
                fix = worker_fix(config, backup)
                if not fix or time.time() - fix > 600:
                    last_good = 0
                    monitor.observe([])
                elif fix > last_good:
                    last_good = fix
                    monitor.observe([{"gps_freshness": "fresh"}])
        except Exception as error:
            monitor.streak = 0
            print(f"GPS worker check skipped: {type(error).__name__}", flush=True)
        stop.wait(30)
