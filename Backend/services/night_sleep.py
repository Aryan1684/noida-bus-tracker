"""Daily sleep mode, using fixed IST offset (India has no DST)."""
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
LINES = ["Hey stranger, even buses need sleep.", "Shhh… the buses are eepy.",
         "Dreaming of a traffic-free Pari Chowk.", "404: Buses awake not found.",
         "Even electric buses need to recharge emotionally.", "No honking, please. Buses are sleeping.",
         "Go to sleep. The buses already did.", "BRB, negotiating with traffic signals in our dreams."]

def config(raw=None):
    return {"enabled": True, "start": "00:30", "end": "04:45",
            "wake_until": 0, "lines": LINES, **(raw or {})}

def effective(raw=None, now=None):
    cfg = config(raw)
    now = (now or datetime.now(IST)).astimezone(IST)
    def boundary(value):
        h, m = map(int, value.split(":"))
        return now.replace(hour=h, minute=m, second=0, microsecond=0)
    start, end = boundary(cfg["start"]), boundary(cfg["end"])
    if end <= start:
        if now < end:
            start -= timedelta(days=1)
        else:
            end += timedelta(days=1)
    stamp = int(now.timestamp()*1000)
    in_window = start <= now < end
    lines = cfg["lines"] or LINES
    return {"active": bool(cfg["enabled"] and in_window and stamp >= cfg["wake_until"]),
            "in_window": in_window, "start_at": int(start.timestamp()*1000),
            "end_at": int(end.timestamp()*1000), "lines": lines,
            "message": lines[(stamp//30000) % len(lines)]}
