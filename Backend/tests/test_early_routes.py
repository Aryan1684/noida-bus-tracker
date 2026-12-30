import json
import time
import unittest
from unittest.mock import patch

import main
from services.backend_role import _forward
from services.public_stops import public_stop
from services.direction_service import ROUTES, calculate_bearing
from services.early_routes import CANDIDATES, with_early_route


def packet(reg, path, leg):
    road = next(route for route in ROUTES if route["id"] == path)["road_legs"][leg]
    mid = len(road) // 2
    a, b = road[mid-1:mid+1]
    return dict(bus_id=reg, latitude=(a[1]+b[1])/2, longitude=(a[0]+b[0])/2,
                gps_heading=calculate_bearing(*a[::-1], *b[::-1]), speed=30,
                vehicle_status="live", gps_fix_time=time.time(), enrichment_status="pending")


class EarlyRoutes(unittest.TestCase):
    def setUp(self):
        self.row = packet("UP21GT2036", "N-R03-PHASE2-OUT", 5)

    def test_candidates_and_direction(self):
        self.assertEqual(len(CANDIDATES), 22)
        for reg, path, leg, family, stop in [
            ("UP21GT2036", "N-R03-PHASE2-OUT", 5, "R3", "Kulesara"),
            ("UP21GT2039", "R4-OUT", 4, "R4", "New Bus Adda Ghaziabad"),
            ("UP14TT1671", "N-R01-BOTANICAL-OUT", 3, "R1", "Ek Murti Chowk"),
            ("UP14RT9754", "VIJAY-NAGAR-OUT", 3, "Via Vijay Nagar", "Gaur City 2 (Taj Highway)"),
            ("UP70PT6855", "N-R02-ADVANT-RETURN", 1, "Expressway", "Advant Sector 142"),
            ("UP14TT1676", "N-R02-ADVANT-OUT", 3, "Expressway", "Sector 159"),
        ]:
            with self.subTest(reg=reg):
                result = with_early_route(packet(reg, path, leg), time.time())
                self.assertEqual(result.get("route_id"), family)
                self.assertEqual(result["likely_next_stop"], stop)
                self.assertEqual(result["route_confidence"], "Low")
                self.assertIsNone(result["likely_destination"])
                self.assertIsNone(result["eta_minutes"])

    def test_shared_roads_and_unobserved_airport(self):
        for reg, path, leg, stop in [
            ("UP21FT7963", "N-R8-OUT", 4, "Airport Surface Parking"),
            ("UP21FT7964", "N-R8-OUT", 3, "Akash (Yamuna Expressway)"),
            ("UP80LT4113", "VIJAY-NAGAR-OUT", 7, "Bisrakh Chowk"),
        ]:
            row = with_early_route(packet(reg, path, leg), time.time())
            self.assertIsNone(row["route_id"])
            self.assertEqual(row["likely_next_stop"], stop)
        row = packet("UP21FT7964", "N-R8-OUT", 4)
        self.assertIs(with_early_route(row, time.time()), row)

    def test_west_needs_two_distinguishing_fixes_and_can_derive_heading(self):
        path = "N-R01-BOTANICAL-OUT"
        row = packet("UP80LT4113", path, 3)
        self.assertIsNone(with_early_route(row, time.time())["route_id"])
        road = next(r for r in ROUTES if r["id"] == path)["road_legs"][3]
        mid = len(road) // 2
        row["gps_heading"] = None
        row["speed_history"] = [
            dict(time=row["gps_fix_time"] - j*30, latitude=road[mid-j*3][1],
                 longitude=road[mid-j*3][0], speed=30) for j in (2, 1)
        ]
        self.assertEqual(with_early_route(row, time.time())["route_id"], "R1")
        row["speed_history"].pop(0)
        self.assertIsNone(with_early_route(row, time.time())["route_id"])

    def test_recheck_cached_match_every_fix(self):
        now = time.time()
        self.assertEqual(with_early_route(self.row, now)["route_id"], "R3")
        for changes in [
            dict(bus_id="UP80KT3703"), dict(speed=0), dict(speed_valid=False),
            dict(gps_fix_time=now-121), dict(gps_fix_time=now+10), dict(latitude=float("nan")),
            dict(vehicle_status="no_signal"), dict(gps_heading=None), dict(gps_heading=True),
            dict(gps_heading=(self.row["gps_heading"]+90) % 360), dict(is_stale=True),
            dict(data_stale=True), dict(snapshot_stale=True), dict(route_match_status="off_route"),
            dict(route_id="R1"), dict(route_path_id="OTHER"), dict(route_confidence="High"),
            dict(stop_source="corridor_history"), dict(eta_minutes=3),
            dict(gps_age_seconds=75, snapshot_age_seconds=50),
            packet("UP21GT2036", "R4-OUT", 4),
        ]:
            row = dict(self.row, **changes)
            self.assertIs(with_early_route(row, now), row, changes)

    def test_stopped_and_stale_keep_route_without_live_claims(self):
        now = time.time()
        for changes, source in [
            (dict(speed=0), "stationary_gps"),
            (dict(vehicle_status="stationary", speed=None), "stationary_gps"),
            (dict(movement_status="stationary"), "stationary_gps"),
            (dict(gps_fix_time=now-3599), "last_known_gps"),
            (dict(snapshot_stale=True), "last_known_gps"),
            (dict(gps_age_seconds=100, snapshot_age_seconds=25), "last_known_gps"),
            (dict(vehicle_status="no_signal", is_stale=True), "last_known_gps"),
        ]:
            row = dict(self.row, gps_heading=None, previous_route_estimate={
                "next_stop": "Old stop", "origin_fix_time": now-30}, **changes)
            result = public_stop(row, now)
            self.assertEqual(result["route_id"], "R3")
            self.assertEqual(result["route_source"], source)
            self.assertEqual(result["route_origin_fix_time"], row["gps_fix_time"])
            self.assertEqual(result["route_confidence"], "Low")
            for field in ("likely_next_stop", "likely_towards", "likely_destination", "eta_minutes"):
                self.assertIsNone(result[field])
            self.assertNotIn("route_id", row)

    def test_stopped_hint_expires_and_yields_to_live_predictions(self):
        now = time.time()
        row = dict(self.row, speed=0)
        for changes in [dict(gps_fix_time=now-3600), dict(gps_fix_time=now+10),
                        dict(route_id="R4"), dict(route_path_id="OTHER"), dict(bus_id="UP80KT3703"),
                        dict(route_match_status="off_route"), dict(latitude=0),
                        dict(longitude=float("nan")), dict(gps_route_anomaly=True)]:
            candidate = dict(row, **changes)
            self.assertIs(public_stop(candidate, now), candidate)
        for candidate in [packet("UP21FT7963", "N-R8-OUT", 4),
                          packet("UP80LT4113", "VIJAY-NAGAR-OUT", 7),
                          packet("UP21GT2036", "R4-OUT", 4)]:
            candidate.update(vehicle_status="stationary", speed=0)
            self.assertIs(public_stop(candidate, time.time()), candidate)
        self.assertEqual(public_stop(row, now)["route_id"], "R3")
        self.assertEqual(public_stop(self.row, now)["likely_next_stop"], "Kulesara")
        self.assertEqual(public_stop(dict(self.row, route_id="R1"), now)["route_id"], "R1")

    def test_version_two_worker_can_supply_stopped_route(self):
        with patch("services.backend_role.requests.Session.request") as request:
            upstream = request.return_value.__enter__.return_value
            upstream.status_code = 200
            upstream.headers = {"content-type": "application/json", "x-tracker-stop-format": "2"}
            row = dict(self.row, speed=0, gps_heading=None)
            upstream.iter_content.return_value = [json.dumps({"buses": [row]}).encode()]
            response = _forward("GET", "/api/buses/nearby", [], {}, "https://worker.example", "test")
            self.assertEqual(json.loads(response.body)["buses"][0]["route_id"], "R3")

    def test_nearby_and_fleet_fallback_leave_snapshot_intact(self):
        with patch("main.get_processed_buses", return_value=[self.row]), \
                patch("main.get_cached_maintenance_settings", return_value={}), \
                patch("main.get_direct_snapshot_status", return_value={"state": "available"}):
            for response in [main.get_nearby_buses(self.row["latitude"], self.row["longitude"], 5),
                             main.get_buses()]:
                self.assertEqual(response["buses"][0]["route_id"], "R3")
                self.assertTrue(response["enrichment_pending"])
        self.assertNotIn("route_id", self.row)
        self.assertNotIn("likely_next_stop", self.row)

    def test_api_supports_previous_worker_format_without_previous_estimate(self):
        with patch("services.backend_role.requests.Session.request") as request:
            upstream = request.return_value.__enter__.return_value
            upstream.status_code = 200
            upstream.headers = {"content-type": "application/json", "x-tracker-stop-format": "1"}
            upstream.iter_content.return_value = [json.dumps({"buses": [self.row]}).encode()]
            response = _forward("GET", "/api/buses/nearby", [], {}, "https://worker.example", "test")
            self.assertEqual(json.loads(response.body)["buses"][0]["route_id"], "R3")

    def test_early_badge_preserves_valid_completed_stop_while_pending(self):
        now = time.time()
        prior = {"next_stop": "Phase 2", "origin_fix_time": now - 60}
        bus = dict(self.row, previous_route_estimate=prior)
        card = public_stop(bus, now)
        self.assertEqual(card["route_id"], "R3")
        self.assertEqual(card["route_source"], "early_gps")
        self.assertEqual(card["stop_source"], "previous_estimate")
        self.assertEqual(card["likely_next_stop"], "Phase 2")
        self.assertEqual(card["likely_towards"], "Phase 2")
        self.assertIsNone(card["eta_minutes"])
        self.assertNotIn("route_id", bus)
        for updated in (public_stop(bus, now+61),
                        public_stop(dict(bus, enrichment_status="complete"), now)):
            self.assertEqual(updated["likely_next_stop"], "Kulesara")

    def test_split_api_keeps_older_worker_badge_and_prior_stop(self):
        row = dict(self.row, route_id="R3", stop_source="early_gps",
                   likely_next_stop="Kulesara", previous_route_estimate={
                       "next_stop":"Phase 2", "origin_fix_time":time.time()-30})
        with patch("services.backend_role.requests.Session.request") as request:
            upstream = request.return_value.__enter__.return_value
            upstream.status_code = 200
            upstream.headers = {"content-type":"application/json", "x-tracker-stop-format":"3"}
            upstream.iter_content.return_value = [json.dumps({"buses":[row]}).encode()]
            response = _forward("GET", "/api/buses/nearby", [], {}, "https://worker.example", "test")
            card = json.loads(response.body)["buses"][0]
            self.assertEqual(card["route_id"], "R3")
            self.assertEqual(card["likely_next_stop"], "Phase 2")
