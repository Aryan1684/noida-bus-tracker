"""Per-process traffic safeguards; no user identifiers or coordinates are stored."""
import os
import re
import threading
import time

from starlette.responses import JSONResponse


def _setting(name, default, low, high):
    try:
        return max(low, min(high, int(os.getenv(name, str(default)))))
    except ValueError:
        return default


class SnapshotCache:
    """Single-flight, bounded TTL cache for shared read-only fleet assembly."""

    def __init__(self, ttl=2, clock=time.monotonic):
        self.ttl = ttl
        self.clock = clock
        self.lock = threading.Lock()
        self.key = None
        self.value = None
        self.expires = 0
        self.hits = 0
        self.misses = 0

    def get(self, key, build):
        if not self.ttl:
            return build()
        with self.lock:
            if self.value is not None and self.key == key and self.clock() < self.expires:
                self.hits += 1
                return self.value
            self.misses += 1
            # Start TTL before assembly; errors never replace or extend a value.
            started = self.clock()
            value = build()
            self.key, self.value, self.expires = key, value, started + self.ttl
            return value

    def stats(self):
        with self.lock:
            return {"ttl_seconds": self.ttl, "hits": self.hits, "misses": self.misses}


fleet_cache = SnapshotCache(_setting("TRAFFIC_FLEET_CACHE_SECONDS", 2, 0, 5))


class TrafficGate:
    """Bound concurrent work by endpoint class, leaving room for core APIs/admin.

    Scope is intentionally process-wide, not IP-based: shared NAT and reverse
    proxies must not accidentally rate-limit all commuters as a single user.
    """
    def __init__(self, limits=None, geo_rate=None, clock=time.monotonic):
        self.limits = limits if limits is not None else {
            "fleet": _setting("TRAFFIC_FLEET_INFLIGHT", 16, 1, 128),
            "analytics": _setting("TRAFFIC_ANALYTICS_INFLIGHT", 8, 1, 128),
            "geocoding": _setting("TRAFFIC_GEOCODING_INFLIGHT", 4, 1, 32),
            "version": _setting("TRAFFIC_VERSION_INFLIGHT", 4, 1, 32),
            "submission": _setting("TRAFFIC_SUBMISSION_INFLIGHT", 2, 1, 32),
        }
        self.enabled = os.getenv("TRAFFIC_GUARD_ENABLED", "1") != "0"
        self.geo_rate = geo_rate if geo_rate is not None else _setting("TRAFFIC_GEOCODING_PER_SECOND", 4, 1, 100)
        self.clock = clock
        self.tokens = float(self.geo_rate)
        self.last_refill = clock()
        self.lock = threading.Lock()
        self.active = dict.fromkeys(self.limits, 0)
        self.accepted = dict.fromkeys(self.limits, 0)
        self.android_requests = {}
        self.rejected = dict.fromkeys(self.limits, 0)

    @staticmethod
    def group(method, path):
        if method == "GET":
            if path in ("/api/buses", "/api/buses/nearby"):
                return "fleet"
            if path in ("/api/search-location", "/api/location-label"):
                return "geocoding"
            if path == "/api/android-version":
                return "version"
        if method == "POST":
            if path.startswith("/api/analytics/"):
                return "analytics"
            if path in ("/api/feedback", "/api/feedback/v2", "/api/report"):
                return "submission"
        return None

    def count_android_request(self, headers):
        # Aggregate only. No identification or inference from IP or location.
        version = next((v for k, v in headers if k.lower() == b"x-app-version"), b"")
        if not re.fullmatch(rb"[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}", version):
            return
        key = version.decode("ascii")
        with self.lock:
            if key not in self.android_requests and len(self.android_requests) >= 64:
                key = "Other"
            self.android_requests[key] = self.android_requests.get(key, 0) + 1

    def acquire(self, group):
        with self.lock:
            if self.active[group] >= self.limits[group]:
                self.rejected[group] += 1
                return False
            if group == "geocoding":
                now = self.clock()
                self.tokens = min(self.geo_rate, self.tokens + max(0, now - self.last_refill) * self.geo_rate)
                self.last_refill = now
                if self.tokens < 1:
                    self.rejected[group] += 1
                    return False
                self.tokens -= 1
            self.active[group] += 1
            self.accepted[group] += 1
            return True

    def release(self, group):
        with self.lock:
            self.active[group] -= 1

    def poll_after(self):
        with self.lock:
            ratio = self.active["fleet"] / self.limits["fleet"]
            return 45 if ratio >= 0.9 else 30 if ratio >= 0.75 else 0

    def stats(self):
        with self.lock:
            return {
                "enabled": self.enabled,
                "scope": "process",
                "android_requests": dict(self.android_requests),
                "groups": {key: {
                    "in_flight": self.active[key], "limit": limit,
                    "accepted": self.accepted[key], "rejected": self.rejected[key],
                } for key, limit in self.limits.items()},
                "geocoding_per_second": self.geo_rate,
            }


traffic_gate = TrafficGate()


class TrafficGuardMiddleware:
    def __init__(self, app, gate=None):
        self.app = app
        self.gate = gate if gate is not None else traffic_gate

    async def __call__(self, scope, receive, send):
        group = self.gate.group(scope.get("method"), scope.get("path", "").rstrip("/"))
        if scope["type"] == "http" and group is not None:
            self.gate.count_android_request(scope.get("headers", ()))
        if scope["type"] != "http" or not self.gate.enabled or group not in self.gate.limits:
            await self.app(scope, receive, send)
            return
        if not self.gate.acquire(group):
            response = JSONResponse(
                {"detail": {"code": "traffic_busy", "message": "We're experiencing high demand right now. Please try again in a little while."}},
                status_code=429,
                headers={"Retry-After": "5", "Cache-Control": "no-store"},
            )
            await response(scope, receive, send)
            return
        async def send_with_poll_hint(message):
            if group == "fleet" and message["type"] == "http.response.start" and message["status"] == 200:
                hint = self.gate.poll_after()
                if hint:
                    message = {**message, "headers": [*message.get("headers", []),
                               (b"x-tracker-poll-after", str(hint).encode("ascii"))]}
            await send(message)

        try:
            await self.app(scope, receive, send_with_poll_hint)
        finally:
            self.gate.release(group)
