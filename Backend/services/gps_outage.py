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
