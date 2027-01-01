"""Expose completed stop estimates to existing website and Android clients."""
import json
from services.stop_names import named_stops

from services.early_routes import with_early_route, with_route_only
from services.stationary_stops import sector90_card, stopped_card
from services.stop_continuity import can_keep


def public_stop(bus, now):
    return named_stops(stopped_card(_estimate(bus, now), now))


def _estimate(bus, now):
    # The cached collector row is shared with other requests and ML consumers.
    # Only the response may expose an older label alongside the current GPS fix.
    hinted = with_route_only(bus, now)
    if hinted is bus:
        hinted = with_early_route(bus, now)
    if hinted is not bus:
        if hinted.get("route_source") != "stationary_gps" and (
                hinted.get("stop_source") != "early_gps" or bus.get("enrichment_status") != "pending"):
            return hinted
        # The card can show the new corridor immediately, but keep the last
        # completed stop until this fix is processed or the estimate expires.
        bus = hinted
    prior = bus.get("previous_route_estimate")
    if not can_keep(bus, prior, now):
        return bus
    stop = prior["next_stop"]
    if (bus.get("enrichment_status") == "complete" and bus.get("likely_next_stop")
            and (bus.get("stop_source") == "corridor_history"
                 or str(bus.get("route_confidence")).lower() in ("high", "medium"))):
        return bus
    return dict(bus, likely_next_stop=stop, likely_towards=stop, route_confidence="Low",
                stop_source="previous_estimate", eta_minutes=None, eta_min=None, eta_max=None,
                eta_status="unavailable", eta_label="ETA unavailable while estimates refresh")


def upgrade_worker_payload(body, now, names_only=False, depot_only=False):
    """Support staggered deploys where an API receives the old collector format."""
    try:
        data = json.loads(body)
        if not isinstance(data, dict) or not isinstance(data.get("buses"), list):
            return body
        changed = False
        for index, bus in enumerate(data["buses"]):
            if isinstance(bus, dict):
                if depot_only:
                    row = sector90_card(bus, now)
                elif names_only:
                    row = named_stops(sector90_card(bus, now))
                else:
                    row = public_stop(bus, now)
                if row is not bus:
                    data["buses"][index] = row
                    changed = True
        if changed:
            return json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    except (ValueError, RecursionError, OverflowError):
        pass
    return body
