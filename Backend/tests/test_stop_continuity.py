import unittest
from services.direction_service import update_bus_history
from services.gps_service import retain_route_estimate, _published_row


class StopContinuity(unittest.TestCase):
    def test_shared_road_uses_packet_direction_and_recent_corridor(self):
        points = [(28.463097, 77.508766, -1090), (28.455767, 77.49951, -950),
                  (28.445232, 77.47789, -680), (28.492443, 77.42312, 0)]
        history = [dict(latitude=lat, longitude=lon, time=5000+t, speed=30)
                   for lat, lon, t in points]
        bus = dict(history[-1], bus_id="UP70PT6855", gps_heading=312, gps_age_seconds=5)
        match = update_bus_history(bus, history)
        self.assertEqual(match["heading_source"], "gps_packet")
        self.assertEqual(match["stop_source"], "corridor_history")
        self.assertIn("Advant Sector 142", match["likely_next_stop"])
        self.assertIsNone(match["likely_destination"])
        self.assertIsNone(match["route_path_id"])
        for change in [dict(gps_heading=132), dict(data_stale=True), dict(vehicle_status="no_signal")]:
            self.assertNotEqual(update_bus_history(dict(bus, **change), history).get("likely_next_stop"),
                                match["likely_next_stop"])
        history[-1]["time"] += 2700
        self.assertIsNone(update_bus_history(bus, history).get("stop_source"))

    def test_pending_uncertain_replacement_and_expiry(self):
        start = 1760000000
        def row(age, **values):
            return dict(bus_id="A", gps_fix_time=start+age, **values)
        first = row(0, enrichment_status="complete", likely_next_stop="Advant", eta_minutes=4)
        pending = row(10, enrichment_status="pending")
        retain_route_estimate(pending, first, start+10)
        self.assertNotIn("eta_minutes", pending)
        uncertain = row(40, enrichment_status="complete", route_confidence="Low",
                        likely_next_stop="Another stop")
        retain_route_estimate(uncertain, pending, start+40)
        self.assertEqual(uncertain["previous_route_estimate"],
                         dict(next_stop="Advant", origin_fix_time=start))
        for changes in [dict(vehicle_status="no_signal"), dict(data_stale=True), dict(bus_id="B"),
                        dict(enrichment_status="complete", route_confidence="High",
                             route_path_id="OUT", likely_next_stop="New stop")]:
            current = dict(row(60), **changes)
            retain_route_estimate(current, uncertain, start+60)
            self.assertNotIn("previous_route_estimate", current)
        expired = row(121)
        retain_route_estimate(expired, uncertain, start+121)
        self.assertNotIn("previous_route_estimate", expired)

    def test_duplicate_fix_does_not_clear_or_refresh_stop(self):
        start = 1760000000
        first = dict(bus_id="A", timestamp=start, vehicle_status="live",
                     likely_next_stop="Advant", enrichment_status="complete")
        repeat = dict(first, fix_unchanged=True, data_stale=True, likely_next_stop=None)
        self.assertEqual(_published_row(repeat, first, start+30), first)
        self.assertIsNone(_published_row(repeat, first, start+121)["likely_next_stop"])
        self.assertIsNone(_published_row(dict(repeat, vehicle_status="no_signal"),
                                         first, start+30)["likely_next_stop"])

    def test_signal_wait_has_fixed_expiry_and_no_eta(self):
        from services.public_stops import public_stop
        t = 1798644882
        previous = dict(bus_id="UP80KT7192", latitude=28.561756, longitude=77.33706,
                        gps_fix_time=t, likely_next_stop="Sector 37", enrichment_status="complete")
        for age in (20, 60, 80, 140, 220, 300, 301):
            bus = dict(bus_id=previous["bus_id"], latitude=28.561756, longitude=77.33706,
                       gps_fix_time=t+age, vehicle_status="live", speed=0,
                       enrichment_status="pending" if age < 80 else "complete")
            retain_route_estimate(bus, previous, t+age)
            card = public_stop(bus, t+age)
            self.assertEqual(card.get("likely_next_stop"), "Sector 37" if age <= 300 else None)
            self.assertIsNone(card.get("eta_minutes"))
            previous = bus

    def test_reject_invalidated_labels(self):
        from services.public_stops import public_stop
        t = 1798644882
        previous = dict(bus_id="B", gps_fix_time=t, likely_next_stop="A",
                        route_path_id="OUT", gps_heading=30, enrichment_status="complete")
        for change in (dict(last_passed_stop="A"), dict(route_path_id="RETURN"),
                       dict(gps_heading=210, speed=35), dict(route_match_status="off_route")):
            bus = dict(bus_id="B", gps_fix_time=t+30, **change)
            retain_route_estimate(bus, previous, t+30)
            self.assertIsNone(public_stop(bus, t+30).get("likely_next_stop"))

    def test_stopped_badge_can_coexist_with_position_backed_label(self):
        from services.public_stops import public_stop
        from unittest.mock import patch
        t = 1798644882
        bus = dict(bus_id="B", gps_fix_time=t, speed=0, latitude=28.5, longitude=77.4,
                   previous_route_estimate=dict(next_stop="Advant", origin_fix_time=t-150,
                                                latitude=28.5, longitude=77.4))
        with patch("services.public_stops.with_route_only",
                   side_effect=lambda row, now: dict(row, route_source="stationary_gps", route_id="R3")):
            self.assertEqual(public_stop(bus,t)["likely_next_stop"],"Advant")
            self.assertNotIn("likely_next_stop",public_stop(dict(bus, latitude=28.51),t))


class StationaryStopTests(unittest.TestCase):
    now = 1798644882

    def card(self, metres=0, **kwargs):
        from math import degrees
        from services.public_stops import public_stop
        row = dict(bus_id="B", gps_fix_time=self.now, speed=0,
                   latitude=28.579635 + degrees(metres / 6371000), longitude=77.362541,
                   route_path_id="N-R01-BOTANICAL-OUT", route_id="R1",
                   route_confidence="High", eta_minutes=3, likely_next_stop="Sector 34")
        row.update(kwargs)
        return public_stop(row, self.now)

    def test_radius_and_following_stop(self):
        for metres in (0, 10, 100, 149.99, 150):
            card = self.card(metres)
            self.assertEqual(card["nearby_place"], "Stopped at Sector 34")
            self.assertEqual(card["stopped_at"], "Sector 34")
            self.assertEqual(card["likely_next_stop"], "Sector 52 Metro Station")
            self.assertIsNone(card["eta_minutes"])
        self.assertNotIn("stopped_at", self.card(150.01))

    def test_no_claim_on_moving_or_bad_data(self):
        for changes in [dict(speed=1), dict(speed_valid=False), dict(gps_fix_time=self.now-121),
                        dict(is_stale=True), dict(speed=None)]:
            self.assertNotIn("stopped_at", self.card(**changes))

    def test_no_direction_or_diversion(self):
        for changes in [dict(route_path_id=None, route_confidence="Low"), dict(possible_diversion=True)]:
            card = self.card(**changes)
            self.assertEqual(card["stopped_at"], "Sector 34")
            self.assertIsNone(card["likely_next_stop"])

    def test_recent_approach(self):
        from services.stationary_stops import stop_index
        from utils.distance import calculate_distance
        entry = next(c for group in stop_index().values() for c in group
                     if c[2] == "Sector 34" and c[4] == "N-R01-BOTANICAL-OUT")
        lon, lat = next((x,y) for x,y in reversed(entry[-1]["road_legs"][0])
                        if .07 < calculate_distance(y,x,*entry[:2]) < .5)
        history = [dict(time=self.now-30, speed=18, latitude=lat, longitude=lon)]
        card = self.card(route_path_id=None, route_confidence="Low", speed_history=history)
        self.assertEqual(card["likely_next_stop"], "Sector 52 Metro Station")


class DepotTests(unittest.TestCase):
    def card(self, lat=28.5333, lon=77.3833, ages=(350, 220, 100), **kwargs):
        from services.public_stops import public_stop
        now = 1798644882
        row = dict(bus_id="B", depot_name="NOIDA ELECTRIC", speed=0, gps_fix_time=now,
                   latitude=lat, longitude=lon, likely_next_stop="Old", eta_minutes=5,
                   speed_history=[dict(time=now-age, speed=0, latitude=lat, longitude=lon)
                                  for age in ages])
        row.update(kwargs)
        return public_stop(row, now)

    def test_parking(self):
        self.assertEqual(self.card(28.5149, 77.40855)["nearby_place"], "At Noida Sector 90 Bus Depot")
        card = self.card()
        self.assertEqual(card["nearby_place"], "Likely at Sector 90 Depot")
        self.assertIsNone(card["likely_next_stop"])
        self.assertIsNone(card["eta_minutes"])
        self.assertEqual(self.card(28.5355, 77.3910)["likely_depot"], "Noida City Centre Depot")
        self.assertEqual(self.card(28.4464, 77.5442)["likely_depot"], "Greater Noida Depot")
        self.assertEqual(self.card(28.44606, 77.54434)["likely_depot"], "Greater Noida Depot")

    def test_exclusions(self):
        for row in (self.card(speed=5), self.card(is_stale=True), self.card(ages=(180, 90)),
                    self.card(ages=(600, 20)), self.card(28.5149, 77.40855, speed=5),
                    self.card(28.5350, 77.3890), self.card(28.57684, 77.35787)):
            self.assertNotIn("likely_depot", row)


class Sector90Tests(unittest.TestCase):
    def test_single_bus_at_depot(self):
        from services.public_stops import public_stop
        now = 1798644882
        row = dict(bus_id="A", latitude=28.51441, longitude=77.40829,
                   speed=0, gps_fix_time=now, nearby_landmark="Sector 137",
                   nearby_place="Near Sector 137", eta_minutes=5)
        for bus in (row, dict(row, latitude=28.514662, longitude=77.41002),
                    dict(row, data_stale=True, fix_unchanged=True, gps_freshness="fresh",
                         gps_fix_time=now-100)):
            card = public_stop(bus, now)
            self.assertEqual(card["nearby_place"], "At Noida Sector 90 Bus Depot")
            self.assertEqual(card["nearby_landmark"], card["likely_depot"])
            self.assertIsNone(card["eta_minutes"])
        self.assertEqual(row["nearby_landmark"], "Sector 137")
        for change in (dict(speed=10), dict(gps_fix_time=now-121), dict(latitude=28.517),
                       dict(vehicle_status="no_signal"), dict(speed_valid=False)):
            self.assertNotIn("likely_depot", public_stop(dict(row, **change), now))

    def test_existing_worker_response(self):
        import json
        from services.public_stops import upgrade_worker_payload
        now = 1798644882
        row = dict(bus_id="A", latitude=28.5149, longitude=77.40855, speed=0, gps_fix_time=now)
        body = json.dumps({"buses": [row]}).encode()
        result = json.loads(upgrade_worker_payload(body, now, depot_only=True))
        self.assertEqual(result["buses"][0]["nearby_place"], "At Noida Sector 90 Bus Depot")
