import os
import time
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.responses import JSONResponse
from services import shared_state
from services.backend_role import BackendRoleMiddleware
from services.fleet_redis import FleetCache, TTL


class Store:
    def __init__(self):
        self.values = {}

    def get(self, key):
        return self.values.get(key)

    def set(self, key, value, nx, px):
        assert nx and 0 < px <= TTL * 1000
        if key in self.values:
            return False
        self.px = px
        self.values[key] = value
        return True


def healthy():
    return JSONResponse({"feed_state": "available", "count": 1, "buses": [{"id": "A"}]},
                        headers={"x-tracker-poll-after": "15", "cache-control": "no-store"})


class FleetRedisTests(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        self.active = True
        self.token = uuid4().hex
        self.enterContext(patch.dict(os.environ, TRACKER_REDIS_URL="redis://example.invalid",
                                     FLEET_REDIS_CACHE="1", COMBINE_WEB_FLEET="1"))
        self.enterContext(patch.object(shared_state, "redis_client", return_value=self.store))
        self.enterContext(patch.object(shared_state, "_retry_at", 0))
        self.forward = self.enterContext(patch("services.backend_role._forward", return_value=healthy()))

    def replica(self, token=None):
        return TestClient(BackendRoleMiddleware(FastAPI(), ("api", "https://worker.example", token or self.token),
                                               cache_allowed=lambda: self.active))

    def test_shared_hit_local_hit_and_expiry(self):
        with patch("services.fleet_redis.time") as clock, patch("services.backend_role.time.time", return_value=100):
            clock.return_value = 100
            first = self.replica().get("/api/buses?_refresh=1")
            self.assertEqual(first.headers["x-tracker-fleet-cache"], "stored")
            client = self.replica()
            for i in range(2):
                result = client.get("/api/buses")
                self.assertEqual(result.content, healthy().body)
                self.assertEqual(result.headers["x-tracker-fleet-cache"], "hit")
                self.assertEqual(result.headers["cache-control"], "no-store")
                self.assertEqual(result.headers["x-tracker-poll-after"], "15")
            self.assertEqual(self.forward.call_count, 1)
            clock.return_value = 100 + TTL
            client.get("/api/buses")
            self.assertEqual(self.forward.call_count, 2)

    def test_slow_miss_reuses_only_remaining_budget(self):
        with patch("services.fleet_redis.time", return_value=107) as clock, patch(
                "services.backend_role.time.time", return_value=100):
            client = self.replica()
            self.assertEqual(client.get("/api/buses").headers["x-tracker-fleet-cache"], "stored")
            self.assertEqual(self.store.px, 1000)
            for replica in (client, self.replica()):
                self.assertEqual(replica.get("/api/buses").headers["x-tracker-fleet-cache"], "hit")
            self.assertEqual(self.forward.call_count, 1)
            clock.return_value = 108
            self.assertNotIn("x-tracker-fleet-cache", client.get("/api/buses").headers)
            self.assertEqual(self.forward.call_count, 2)

    def test_expiring_snapshot_or_fix_not_reused(self):
        stamp = 1798377200
        with patch("services.fleet_redis.time", return_value=stamp), patch(
                "services.backend_role.time.time", return_value=stamp):
            for bus in ({"stop_source":"early_gps","gps_fix_time":stamp-115},
                        {"stop_source":"previous_estimate","previous_route_estimate":{"origin_fix_time":stamp-115}},
                        {"snapshot_age_seconds": 295}, {"gps_fix_time": stamp - 3595},
                        {"gps_age_seconds": 3590, "snapshot_age_seconds": 6}):
                self.forward.return_value = JSONResponse({"feed_state":"available","count":1,"buses":[bus]})
                self.assertNotIn("x-tracker-fleet-cache", self.replica().get("/api/buses").headers)
            self.assertFalse(self.store.values)

    def test_isolation_and_sleep(self):
        client = self.replica()
        client.get("/api/buses")
        self.replica(uuid4().hex).get("/api/buses")
        client.get("/api/buses/nearby?lat=28")
        client.get("/api/buses?filter=one")
        client.get("/api/buses", headers={"x-app-version": "2.1.17"})
        client.get("/api/buses", headers={"authorization": "private"})
        self.active = False
        self.forward.return_value = JSONResponse({"kind": "sleep"}, 503)
        self.assertEqual(client.get("/api/buses").status_code, 503)
        self.assertEqual(self.forward.call_count, 7)

    def test_invalid_value_and_outage(self):
        self.replica().get("/api/buses")
        key = next(iter(self.store.values))
        self.store.values[key] += "changed"
        self.assertEqual(self.replica().get("/api/buses").content, healthy().body)
        with patch.object(shared_state, "redis_client", side_effect=TimeoutError):
            self.assertEqual(self.replica().get("/api/buses").content, healthy().body)
        self.assertEqual(self.forward.call_count, 3)

    def test_non_live_and_errors_are_never_stored(self):
        client = self.replica()
        for result in [JSONResponse({}, 503), JSONResponse({"feed_state":"expired","buses":[],"count":0}),
                       JSONResponse({"feed_state":"available","enrichment_pending":True,"buses":[],"count":0})]:
            self.forward.return_value = result
            client.get("/api/buses")
        self.assertEqual(self.store.values, {})

    def test_live_gps_pending_route_stays_pending(self):
        bus = {"gps_fix_time": time.time(), "enrichment_status": "pending"}
        data = {"feed_state": "available", "count": 1, "buses": [bus], "enrichment_pending": True}
        for stale in (True, False):
            bus["snapshot_stale"] = stale
            self.forward.return_value = JSONResponse(data)
            first = self.replica().get("/api/buses")
            self.assertEqual(first.headers.get("x-tracker-fleet-cache"), None if stale else "stored")
        hit = self.replica().get("/api/buses")
        self.assertEqual(hit.headers["x-tracker-fleet-cache"], "hit")
        self.assertEqual(hit.json(), data)
        self.assertEqual(self.forward.call_count, 2)

    def test_no_redis_account_required(self):
        os.environ.pop("FLEET_REDIS_CACHE")
        os.environ.pop("TRACKER_REDIS_URL")
        client = self.replica()
        with patch("services.shared_state.command") as command:
            first = client.get("/api/buses")
            self.assertEqual(first.headers["x-tracker-fleet-cache"], "local")
            second = client.get("/api/buses?_refresh=1")
            self.assertEqual(second.headers["x-tracker-fleet-cache"], "hit")
            self.assertEqual(second.content, first.content)
            command.assert_not_called()
            self.assertEqual(self.forward.call_count, 1)
            self.replica().get("/api/buses")
            self.assertEqual(self.forward.call_count, 2)

    def test_redis_timeout_retains_local_copy(self):
        with patch.object(shared_state, "redis_client", side_effect=TimeoutError):
            client = self.replica()
            self.assertEqual(client.get("/api/buses").headers["x-tracker-fleet-cache"], "local")
            self.assertEqual(client.get("/api/buses").headers["x-tracker-fleet-cache"], "hit")
            self.assertEqual(self.forward.call_count, 1)

    def test_opt_out(self):
        os.environ["FLEET_REDIS_CACHE"] = "0"
        client = self.replica()
        client.get("/api/buses")
        client.get("/api/buses")
        self.assertEqual(self.forward.call_count, 2)
        self.assertFalse(self.store.values)

    @unittest.skipUnless(os.getenv("TEST_FLEET_REDIS_URL"), "requires disposable Redis")
    def test_real_redis(self):
        from redis import Redis
        db = Redis.from_url(os.environ["TEST_FLEET_REDIS_URL"], decode_responses=True)
        self.addCleanup(db.close)
        key = FleetCache("https://worker.example", self.token, 1024).key
        self.addCleanup(db.delete, key)
        with patch.object(shared_state, "redis_client", return_value=db):
            self.replica().get("/api/buses")
            self.assertTrue(0 < db.pttl(key) <= TTL * 1000)
            self.assertEqual(self.replica().get("/api/buses").content, healthy().body)
            self.assertEqual(self.forward.call_count, 1)
