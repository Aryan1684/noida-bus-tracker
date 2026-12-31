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
