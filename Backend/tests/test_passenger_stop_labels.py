import unittest
from unittest.mock import patch

import main


class PassengerStopLabels(unittest.TestCase):
    def test_stop_names_override_map_pois_only_near_stops(self):
        with patch.object(main, "_fetch_reverse_place_label") as lookup:
            for lat, lon, name in [(28.480835, 77.498591, "Jagat Farm"),
                                   (28.597607, 77.400276, "Parthala"),
                                   (28.365739, 77.537924, "Galgotia University"),
                                   (28.1720625, 77.5974531, "Noida International Airport")]:
                self.assertEqual(main.get_location_label(lat, lon)["label"], name)
                self.assertEqual(main._nearest_landmark_label(lat, lon)["label"], name)
            lookup.assert_not_called()
            self.assertIsNone(main._passenger_stop_label(28.49, 77.498591))

    def test_old_collector_and_saved_estimates_are_renamed_away_from_stop(self):
        import json
        from services.public_stops import upgrade_worker_payload
        old = "Free Public Convenience (DOWN)"
        row = dict(latitude=28.474, longitude=77.504105, likely_next_stop=old,
                   nearby_place="Near " + old, previous_route_estimate={"next_stop": old},
                   route_segment_to="Free Public Convenience (R2 DOWN)",
                   next_stops=[old, "Sector 121 CNG Station", "Akash (Yamuna Expressway)",
                               "Airport Surface Parking"])
        data = json.dumps({"buses": [row]}).encode()
        fixed = upgrade_worker_payload(data, 0, names_only=True)
        self.assertNotIn(b"Free Public Convenience", fixed)
        self.assertEqual(json.loads(fixed)["buses"][0]["next_stops"],
                         ["Jagat Farm (DOWN)", "Parthala", "Galgotia University",
                          "Noida International Airport"])
        self.assertEqual(upgrade_worker_payload(fixed, 0, names_only=True), fixed)
