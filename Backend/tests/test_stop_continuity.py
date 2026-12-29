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
