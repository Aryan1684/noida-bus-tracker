"""Expose completed stop estimates to existing website and Android clients."""
import json

from services.early_routes import with_early_route, with_route_only
from services.gps_timestamp import parse_gps_timestamp


def public_stop(bus, now):
    # The cached collector row is shared with other requests and ML consumers.
    # Only the response may expose an older label alongside the current GPS fix.
    hinted = with_route_only(bus, now)
    if hinted is bus:
        hinted = with_early_route(bus, now)
    if hinted is not bus:
        if hinted.get("stop_source") != "early_gps" or bus.get("enrichment_status") != "pending":
            return hinted
        # The card can show the new corridor immediately, but keep the last
        # completed stop until this fix is processed or the estimate expires.
        bus = hinted
    prior = bus.get("previous_route_estimate")
    if not isinstance(prior, dict):
        return bus
    origin = parse_gps_timestamp(prior.get("origin_fix_time"), now)
    fix = parse_gps_timestamp(bus.get("gps_fix_time") or bus.get("timestamp"), now)
    stop = prior.get("next_stop")
    if (not isinstance(stop, str) or stop.strip().lower() in ("", "unknown", "unknownroute", "unavailable")
            or origin is None or fix is None or not now - 120 <= origin <= fix <= now + 120
            or origin > now or bus.get("data_stale") or bus.get("snapshot_stale") or bus.get("is_stale")
            or bus.get("vehicle_status") in ("no_signal", "offline", "unavailable")):
        return bus
    if (bus.get("enrichment_status") == "complete" and bus.get("likely_next_stop")
            and (bus.get("stop_source") == "corridor_history"
                 or str(bus.get("route_confidence")).lower() in ("high", "medium"))):
        return bus
    return dict(bus, likely_next_stop=stop, likely_towards=stop, route_confidence="Low",
                stop_source="previous_estimate", eta_minutes=None, eta_min=None, eta_max=None,
                eta_status="unavailable", eta_label="ETA unavailable while estimates refresh")


def upgrade_worker_payload(body, now):
    """Support staggered deploys where an API receives the old collector format."""
    try:
        data = json.loads(body)
        if not isinstance(data, dict) or not isinstance(data.get("buses"), list):
            return body
        changed = False
        for index, bus in enumerate(data["buses"]):
            if isinstance(bus, dict):
                row = public_stop(bus, now)
                if row is not bus:
                    data["buses"][index] = row
                    changed = True
        if changed:
            return json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    except (ValueError, RecursionError, OverflowError):
        pass
    return body
