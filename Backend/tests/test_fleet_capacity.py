import asyncio
import os
import unittest
from unittest.mock import patch

import httpx
from starlette.responses import JSONResponse
from services.backend_role import BackendRoleMiddleware
from services.traffic_control import TrafficGate, TrafficGuardMiddleware


class FleetCapacity(unittest.IsolatedAsyncioTestCase):
    async def exercise(self, nearby):
        with patch.dict(os.environ, FLEET_REDIS_CACHE="0", COMBINE_WEB_FLEET="1",
                        TRAFFIC_GUARD_ENABLED="1", TRAFFIC_FLEET_INFLIGHT=""):
            gate = TrafficGate()
            api = BackendRoleMiddleware(None, ("api", "https://test.invalid", "a"*40))
        self.assertEqual(gate.limits["fleet"], 50)
        transport = httpx.ASGITransport(app=TrafficGuardMiddleware(api, gate))
        release = asyncio.Event()
        ready = asyncio.Event()
        active = peak = calls = 0

        async def upstream(fn, method, path, query, *args):
            nonlocal active, peak, calls
            if path == "/api/health":
                return JSONResponse({"healthy": True})
            active += 1
            calls += 1
            peak = max(peak, active)
            if active == (6 if nearby else 1):
                ready.set()
            await release.wait()
            active -= 1
            return JSONResponse({"lat": dict(query).get("lat")})

        with patch("services.backend_role.run_in_threadpool", side_effect=upstream):
            async with httpx.AsyncClient(transport=transport, base_url="https://test.invalid") as client:
                tasks = [asyncio.create_task(client.get(
                    f"/api/buses/nearby?lat={i}&lon=77" if nearby else "/api/buses"))
                    for i in range(50)]
                try:
                    await asyncio.wait_for(ready.wait(), 2)
                    self.assertEqual(gate.stats()["groups"]["fleet"]["in_flight"], 50)
                    extra = await client.get("/api/buses")
                    self.assertEqual(extra.status_code, 429)
                    self.assertIn("retry-after", extra.headers)
                    self.assertEqual((await client.get("/api/health")).status_code, 200)
                finally:
                    release.set()
                    results = await asyncio.gather(*tasks)
                self.assertTrue(all(r.status_code == 200 for r in results))
                self.assertEqual(calls, 50 if nearby else 1)
                self.assertEqual(peak, 6 if nearby else 1)
                if nearby:
                    self.assertEqual([r.json()["lat"] for r in results], list(map(str, range(50))))
                self.assertEqual((await client.get("/api/buses")).status_code, 200)

    async def test_fifty_shared(self):
        await self.exercise(False)

    async def test_fifty_nearby(self):
        await self.exercise(True)

    async def test_queue_timeout_and_recovery(self):
        api = BackendRoleMiddleware(None, ("api", "https://test.invalid", "x"*40))
        api.fleet_slots = asyncio.BoundedSemaphore(1)
        await api.fleet_slots.acquire()
        with patch("services.backend_role._FLEET_WAIT_SECONDS", .01), \
             patch("services.backend_role._forward", return_value=JSONResponse({})) as call:
            args = ("GET", "/api/buses/nearby", [], {}, True)
            self.assertEqual((await api._fetch(*args)).status_code, 429)
            call.assert_not_called()
            api.fleet_slots.release()
            self.assertEqual((await api._fetch(*args)).status_code, 200)
