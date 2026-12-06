"""Full FastAPI HTTP contract, entirely mocked GPS and no lifespan/background jobs."""
import unittest
import time
from unittest.mock import patch
from fastapi.testclient import TestClient
import main
from services.traffic_control import traffic_gate

ORIGIN = "https://noidabus.netlify.app"


class TrafficHttpContract(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app, raise_server_exceptions=True)
        self.addCleanup(self.client.close)
        maintenance = patch("main.get_cached_maintenance_settings", return_value={"enabled": False})
        maintenance.start()
        self.addCleanup(maintenance.stop)

    def test_expired_and_warming_are_distinct_and_not_cached(self):
        for state in ("warming", "expired"):
            with self.subTest(state=state), \
                 patch("main.get_direct_snapshot_status", return_value={"state": state, "snapshot_age_seconds": 400}), \
                 patch("main.get_cached_direct_live_buses", return_value=[]):
                r = self.client.get("/api/buses", headers={"Origin": ORIGIN})
                self.assertEqual(r.status_code, 503)
                self.assertEqual(r.json()["detail"]["code"], state)
                self.assertEqual(r.headers["retry-after"], "5")
                self.assertIn("no-store", r.headers["cache-control"])
                self.assertEqual(r.headers["access-control-allow-origin"], ORIGIN)

    def test_empty_feed_is_success_not_outage(self):
        with patch("main.get_direct_snapshot_status", return_value={"state": "empty"}):
            r = self.client.get("/api/buses")
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json()["buses"], [])
            self.assertEqual(r.json()["feed_state"], "empty")

    def test_overload_cors_maintenance_and_recovery(self):
        acquired = 0
        try:
            for _ in range(traffic_gate.limits["fleet"]):
                self.assertTrue(traffic_gate.acquire("fleet"))
                acquired += 1
            for path in ("/api/buses", "/api/buses/nearby?lat=28.5&lon=77.4"):
                r = self.client.get(path, headers={"Origin": ORIGIN})
                self.assertEqual(r.status_code, 429)
                self.assertEqual(r.json()["detail"]["code"], "traffic_busy")
                self.assertEqual(r.headers["retry-after"], "5")
                self.assertEqual(r.headers["access-control-allow-origin"], ORIGIN)
                self.assertIn("Retry-After", r.headers["access-control-expose-headers"])
            with patch("main.get_cached_maintenance_settings", return_value={"enabled": True, "message": "Scheduled service"}):
                r = self.client.get("/api/buses")
                self.assertEqual(r.status_code, 503)
                self.assertTrue(r.json()["maintenance"])
            r = self.client.get("/api/buses", headers={"X-App-Version": "2.0.1", "X-App-Platform": "android"})
            self.assertEqual(r.status_code, 503)
            self.assertTrue(r.json()["update_required"])
        finally:
            for _ in range(acquired):
                traffic_gate.release("fleet")
        with patch("main.get_direct_snapshot_status", return_value={"state": "empty"}):
            self.assertEqual(self.client.get("/api/buses").status_code, 200)

    def test_traffic_metrics_require_admin(self):
        with patch("main.verify_admin_token", return_value=False):
            self.assertEqual(self.client.get("/api/admin/traffic").status_code, 401)
        with patch("main.verify_admin_token", return_value=True):
            r = self.client.get("/api/admin/traffic")
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json()["admission"]["scope"], "process")

    def test_hour_old_bus_hidden_on_both_endpoints_and_returns_with_new_fix(self):
        now = time.time()
        def bus(bus_id, age):
            return {"bus_id":bus_id,"latitude":28.5,"longitude":77.4,"gps_fix_time":now-age}
        snapshot = {"state":"available"}
        records = [bus("FRESH", 3599), bus("EXPIRED", 3600), bus("OLDER", 7200)]
        with patch("main.get_direct_snapshot_status", return_value=snapshot), patch("main.time.time", return_value=now), patch("main.get_processed_buses", return_value=records):
            for path in ("/api/buses", "/api/buses/nearby?lat=28.5&lon=77.4&radius=5"):
                r = self.client.get(path)
                self.assertEqual(r.status_code, 200)
                self.assertEqual([b["bus_id"] for b in r.json()["buses"]], ["FRESH"])
            records[1] = bus("EXPIRED", 0)
            for path in ("/api/buses", "/api/buses/nearby?lat=28.5&lon=77.4&radius=5"):
                self.assertEqual({b["bus_id"] for b in self.client.get(path).json()["buses"]}, {"FRESH","EXPIRED"})
