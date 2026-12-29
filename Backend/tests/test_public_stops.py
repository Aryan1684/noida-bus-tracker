import json
import time
import unittest
from unittest.mock import patch

import main
from services.backend_role import _forward
from services.public_stops import public_stop


class PublicStops(unittest.TestCase):
    def setUp(self):
        self.now = time.time()
        self.row = dict(bus_id="TEST", latitude=28.5, longitude=77.4, gps_fix_time=self.now,
                        vehicle_status="live", enrichment_status="pending",
                        previous_route_estimate={"next_stop": "Advant", "origin_fix_time": self.now-20})

    def test_both_endpoints_publish_to_existing_clients_without_mutating_snapshot(self):
        with patch("main.get_processed_buses", return_value=[self.row]), \
                patch("main.get_cached_maintenance_settings", return_value={}), \
                patch("main.get_direct_snapshot_status", return_value={"state": "available"}):
            for result in [main.get_buses(), main.get_nearby_buses(28.5, 77.4, 5)]:
                bus = result["buses"][0]
                self.assertTrue(result["enrichment_pending"])
                self.assertEqual(bus["likely_next_stop"], "Advant")
                self.assertEqual(bus["likely_towards"], "Advant")
                self.assertEqual(bus["stop_source"], "previous_estimate")
                self.assertEqual(bus["gps_fix_time"], self.now)
                self.assertIsNone(bus["eta_minutes"])
            self.assertNotIn("likely_next_stop", self.row)

    def test_confirmed_replacement_and_invalid_prior(self):
        ready = dict(self.row, enrichment_status="complete", route_confidence="High",
                     likely_next_stop="Sector 105")
        self.assertEqual(public_stop(ready, self.now)["likely_next_stop"], "Sector 105")
        for change in (dict(data_stale=True), dict(vehicle_status="no_signal"),
                       dict(snapshot_stale=True), dict(gps_fix_time=self.now-40)):
            self.assertNotIn("likely_next_stop", public_stop(dict(self.row, **change), self.now))
        self.assertNotIn("likely_next_stop", public_stop(self.row, self.now+101))

    def test_split_api_can_serve_older_worker(self):
        with patch("services.backend_role.requests.Session.request") as request:
            upstream = request.return_value.__enter__.return_value
            upstream.status_code = 200
            upstream.headers = {"content-type": "application/json"}
            upstream.iter_content.return_value = [json.dumps({"buses": [self.row]}).encode()]
            for path in ("/api/buses", "/api/buses/nearby"):
                response = _forward("GET", path, [], {}, "https://worker.example", "test")
                self.assertEqual(json.loads(response.body)["buses"][0]["likely_next_stop"], "Advant")
