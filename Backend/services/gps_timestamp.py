"""Normalize genuine upstream GPS times consistently across cache and storage."""
import math
import time
from datetime import datetime
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")

def parse_gps_timestamp(value, now=None):
    if value is None or isinstance(value, bool):
        return None
    now = time.time() if now is None else now
    raw = str(value).strip()
    if not raw:
        return None
    try:
        number = float(raw)
        if not math.isfinite(number) or number <= 0:
            return None
        # Unix seconds, milliseconds or microseconds.
        if number >= 1e15:
            number /= 1e6
        elif number >= 1e12:
            number /= 1000
        return number if number >= 946684800 else None
    except ValueError:
        pass
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        parsed = None
        for pattern in ("%d/%m/%Y %H:%M:%S", "%d-%m-%Y %H:%M:%S",
                        "%Y/%m/%d %H:%M:%S", "%d/%m/%Y %I:%M:%S %p",
                        "%d-%m-%Y %I:%M:%S %p"):
            try:
                parsed = datetime.strptime(raw, pattern)
                break
            except ValueError:
                continue
        if parsed is None:
            return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=IST)
    stamp = parsed.timestamp()
    # Existing feed quirk: local IST wall time labelled Z. Correct only if
    # the UTC interpretation is future and the local one is plausible.
    if raw.upper().endswith("Z") and stamp > now + 120:
        local = parsed.replace(tzinfo=IST).timestamp()
        if now - 86400 <= local <= now + 120:
            stamp = local
    return stamp if math.isfinite(stamp) else None


PUBLIC_BUS_MAX_AGE_SECONDS = 3600

def public_bus_visible(bus, now=None):
    """Hide proven one-hour-old fixes; never use request time as a GPS fix."""
    now = time.time() if now is None else now
    fix = parse_gps_timestamp(bus.get("gps_fix_time") or bus.get("source_timestamp") or bus.get("timestamp"), now)
    if fix is not None and fix <= now + 120:
        return now - fix < PUBLIC_BUS_MAX_AGE_SECONDS
    try:
        age = float(bus.get("gps_age_seconds"))
        snapshot_age = float(bus.get("snapshot_age_seconds") or 0)
        if math.isfinite(age) and age >= 0 and math.isfinite(snapshot_age) and snapshot_age >= 0:
            return age + snapshot_age < PUBLIC_BUS_MAX_AGE_SECONDS
    except (TypeError, ValueError):
        pass
    # Unknown time retains existing unknown/stale treatment, never a fabricated fix.
    return True
