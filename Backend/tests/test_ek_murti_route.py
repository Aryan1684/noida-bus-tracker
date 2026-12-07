import unittest
from services import direction_service as ds


class EkMurtiRouteTests(unittest.TestCase):
    def test_waypoint_sequence_and_road_alignment(self):
        route = next(r for r in ds.ROUTES if r["id"] == "N-R01-BOTANICAL-OUT")
        self.assertEqual(len(route["points"]), 15)
        self.assertEqual(route["points"][0], "Botanical Garden (R1)")
        self.assertEqual(route["points"][4], "Ek Murti Chowk")
        self.assertEqual(route["points"][-1], "P3 Gol Chakkar")
        self.assertEqual(len(route["road_legs"]), 14)
        for i, leg in enumerate(route["road_legs"]):
            self.assertEqual(tuple(reversed(leg[0])), ds.LANDMARKS[route["points"][i]])
            self.assertEqual(tuple(reversed(leg[-1])), ds.LANDMARKS[route["points"][i+1]])
            lon, lat = leg[len(leg)//2]
            match = ds.nearest_segment(lat, lon, ds._single_leg(route, i))
            self.assertLess(match["distance"], 0.001)
            self.assertIn("bearing", match)

    def test_return_is_explicitly_unverified(self):
        route = next(r for r in ds.ROUTES if r["id"] == "N-R01-PARI-RETURN")
        self.assertTrue(route["alignment_unverified"])
        self.assertEqual(route["points"][0], "P3 Gol Chakkar (DOWN)")
        self.assertEqual(route["points"][-1], "Botanical Garden (DOWN)")

    def test_down_kasna_route_is_distinct_and_continuous(self):
        route = next(r for r in ds.ROUTES if r["id"] == "N-R01-KASNA-RETURN")
        self.assertTrue(route["alignment_unverified"])
        self.assertEqual(route["points"][0], "Kasna Village (DOWN)")
        self.assertEqual(route["points"][-1], "Botanical Garden (DOWN)")
        self.assertLess(route["points"].index("D-Mart Chowk (DOWN)"), route["points"].index("Ek Murti Chowk (DOWN)"))
        self.assertLess(route["points"].index("Ek Murti Chowk (DOWN)"), route["points"].index("Chaar Murti after Ek Murti (DOWN)"))
        for i, leg in enumerate(route["road_legs"]):
            self.assertEqual(tuple(reversed(leg[0])), ds.LANDMARKS[route["points"][i]])
            self.assertEqual(tuple(reversed(leg[-1])), ds.LANDMARKS[route["points"][i+1]])


if __name__ == "__main__":
    unittest.main()
