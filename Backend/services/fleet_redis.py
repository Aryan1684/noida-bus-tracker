"""Bounded shared public fleet snapshot for split API replicas."""
import base64
import hashlib
import hmac
import json
import os
from time import time
import zlib
from collections import Counter

from starlette.responses import Response
from services import shared_state
from services.gps_timestamp import public_bus_visible

# Include queue, network and processing time. Never renew on a hit.
TTL = 8
MAX_VALUE = 512 * 1024
stats = Counter()


def enabled():
    return os.getenv("FLEET_REDIS_CACHE") != "0"


class FleetCache:
    def __init__(self, origin, token, max_body):
        self.secret = hmac.digest(token.encode(), b"fleet-cache-v1:" + origin.encode(), "sha256")
        self.key = "nbt:fleet:v2:" + hashlib.sha256(self.secret).hexdigest()[:24]
        self.max_body = max_body
        self.local = None
        self.shared = os.getenv("FLEET_REDIS_CACHE") == "1" and bool(os.getenv("TRACKER_REDIS_URL"))

    def read(self):
        if self.local:
            stamp, response = self.local
            if 0 <= time() - stamp < TTL:
                stats["local_hits"] += 1
                return response
            self.local = None
        if not self.shared:
            stats["misses"] += 1
            return None
        raw = shared_state.command(lambda r: r.get(self.key))
        if not raw:
            stats["misses"] += 1
            return None
        try:
            if len(raw) > MAX_VALUE:
                raise ValueError
            tag, payload = raw.split(":", 1)
            if not hmac.compare_digest(tag, hmac.new(self.secret, payload.encode(), "sha256").hexdigest()):
                raise ValueError
            stamp, hint, encoded = payload.split(":", 2)
            stamp = float(stamp)
            if not 0 <= time() - stamp < TTL:
                stats["expired"] += 1
                return None
            decoder = zlib.decompressobj()
            body = decoder.decompress(base64.b64decode(encoded, validate=True), self.max_body + 1)
            if not decoder.eof or len(body) > self.max_body:
                raise ValueError
            if not 0 <= time() - stamp < TTL:
                stats["expired"] += 1
                return None
            headers = {"cache-control": "no-store"}
            if hint:
                headers["x-tracker-poll-after"] = hint
            response = Response(body, media_type="application/json", headers=headers)
            self.local = stamp, response
            stats["redis_hits"] += 1
            return response
        except (ValueError, TypeError, zlib.error):
            stats["invalid"] += 1
            return None

    def store(self, response, stamp):
        if response.status_code != 200 or len(response.body) > self.max_body:
            return
        if response.headers.get("content-type", "").split(";")[0] != "application/json":
            return
        try:
            data = json.loads(response.body)
        except (ValueError, RecursionError):
            return
        if (not isinstance(data, dict) or data.get("feed_state") != "available"
                or data.get("maintenance")
                or not isinstance(data.get("buses"), list) or data.get("count") != len(data["buses"])):
            return
        # Enrichment may lag for some vehicles for the entire GPS cycle.
        # Share the original payload including all pending and freshness flags.
        if any(not isinstance(bus, dict) or bus.get("snapshot_stale") for bus in data["buses"]):
            return
        if data.get("enrichment_pending") and not any(
                bus.get("enrichment_status") == "pending" and bus.get("gps_fix_time")
                for bus in data["buses"]):
            return
        # Do not extend visibility past the public fix cutoff or the minimum
        # collector expiry window, even if a refresh arrives near the boundary.
        for bus in data["buses"]:
            if bus.get("route_source") == "early_gps" or bus.get("stop_source") == "early_gps":
                fix = bus.get("gps_fix_time")
                if not isinstance(fix, (int, float)) or not 0 <= stamp - fix < 120 - TTL:
                    return
            if bus.get("stop_source") == "previous_estimate":
                prior = bus.get("previous_route_estimate")
                origin = prior.get("origin_fix_time") if isinstance(prior, dict) else None
                if not isinstance(origin, (int, float)) or not 0 <= stamp - origin < 120 - TTL:
                    return
            age = bus.get("snapshot_age_seconds")
            if age is not None and (not isinstance(age, (int, float)) or not 0 <= age < 300 - TTL):
                return
            projected = dict(bus, snapshot_age_seconds=(age or 0) + TTL)
            if not public_bus_visible(projected, stamp + TTL):
                return
        hint = response.headers.get("x-tracker-poll-after", "")
        if hint and not hint.isdecimal():
            return
        # A single immutable response per process. Retain the original deadline
        # even when Redis is missing, unreachable, or over its value limit.
        if not 0 <= time() - stamp < TTL:
            stats["skipped"] += 1
            return
        self.local = stamp, response
        if not self.shared:
            return "local"
        encoded = base64.b64encode(zlib.compress(response.body, 1)).decode()
        payload = f"{stamp}:{hint}:{encoded}"
        value = hmac.new(self.secret, payload.encode(), "sha256").hexdigest() + ":" + payload
        remaining = int((stamp + TTL - time()) * 1000)
        if remaining <= 0 or len(value) > MAX_VALUE:
            stats["skipped"] += 1
            return "local"
        # Never overwrite the winner of a concurrent miss on another replica.
        if shared_state.command(lambda r: r.set(self.key, value, nx=True, px=remaining)):
            stats["writes"] += 1
            stats["value_bytes_written"] += len(value)
            return "stored"
        stats["writes_skipped"] += 1
        return "local"
