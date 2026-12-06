import asyncio
import unittest
from unittest.mock import patch

from services.traffic_control import SnapshotCache, TrafficGate, TrafficGuardMiddleware


class SnapshotCacheTests(unittest.TestCase):
    def test_expiry_new_snapshot_and_disabled(self):
        now = [0]
        cache = SnapshotCache(2, clock=lambda: now[0])
        self.assertEqual(cache.get("a", lambda: [1]), [1])
        self.assertEqual(cache.get("a", lambda: [2]), [1])
        self.assertEqual(cache.get("b", lambda: [3]), [3])
        now[0] = 2
        self.assertEqual(cache.get("b", lambda: [4]), [4])
        self.assertEqual(cache.stats(), {"ttl_seconds": 2, "hits": 1, "misses": 3})
        disabled = SnapshotCache(0)
        self.assertEqual(disabled.get("a", lambda: [1]), [1])
        self.assertEqual(disabled.get("a", lambda: [2]), [2])

    def test_failed_refresh_not_cached(self):
        cache = SnapshotCache(2)
        def fail():
            raise RuntimeError("unavailable")
        with self.assertRaises(RuntimeError):
            cache.get("a", fail)
        self.assertEqual(cache.get("a", lambda: [1]), [1])


class TrafficGateTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.gate = TrafficGate(limits={"fleet": 1, "geocoding": 1, "analytics": 1},
                                geo_rate=2, clock=lambda: self.now)
        self.gate.enabled = True

    now = 0

    def test_geocoding_budget_and_fleet_isolation(self):
        for _ in range(2):
            self.assertTrue(self.gate.acquire("geocoding"))
            self.gate.release("geocoding")
        self.assertFalse(self.gate.acquire("geocoding"))
        self.assertTrue(self.gate.acquire("fleet"))
        self.gate.release("fleet")
        self.now = .5
        self.assertTrue(self.gate.acquire("geocoding"))
        self.gate.release("geocoding")

    async def test_overload_retry_and_exempt_health(self):
        entered, unblock = asyncio.Event(), asyncio.Event()
        async def app(scope, receive, send):
            if scope["path"] == "/api/buses":
                entered.set()
                await unblock.wait()
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"ok"})
        middleware = TrafficGuardMiddleware(app, self.gate)

        async def request(path):
            messages = []
            async def receive():
                return {"type": "http.request", "body": b""}
            async def send(message):
                messages.append(message)
            await middleware({"type": "http", "method": "GET", "path": path}, receive, send)
            return messages

        first = asyncio.create_task(request("/api/buses"))
        try:
            await entered.wait()
            blocked = await request("/api/buses/nearby")
            self.assertEqual(blocked[0]["status"], 429)
            self.assertIn((b"retry-after", b"5"), blocked[0]["headers"])
            self.assertEqual((await request("/api/health"))[0]["status"], 200)
        finally:
            unblock.set()
            await first
        self.assertEqual(self.gate.stats()["groups"]["fleet"]["in_flight"], 0)
        resumed = await request("/api/buses")
        self.assertEqual(resumed[0]["status"], 200)
        self.assertIn((b"x-tracker-poll-after", b"90"), resumed[0]["headers"])

    async def test_exception_releases_slot(self):
        async def fail(scope, receive, send):
            raise RuntimeError("failed")
        middleware = TrafficGuardMiddleware(fail, self.gate)
        with self.assertRaises(RuntimeError):
            await middleware({"type": "http", "method": "GET", "path": "/api/buses"}, None, None)
        self.assertEqual(self.gate.stats()["groups"]["fleet"]["in_flight"], 0)
        self.assertTrue(self.gate.acquire("fleet"))
        self.gate.release("fleet")

    def test_health_admin_preflight_exempt(self):
        for method, path in [("GET", "/api/health"), ("GET", "/api/admin/traffic"),
                             ("OPTIONS", "/api/buses"), ("GET", "/api/maintenance")]:
            self.assertIsNone(self.gate.group(method, path))
