import unittest
from services import direction_service as ds


class EkMurtiRouteTests(unittest.TestCase):
    def test_waypoint_sequence_and_road_alignment(self):
        route = next(r for r in ds.ROUTES if r["id"] == "N-R01-BOTANICAL-OUT")
        self.assertEqual(len(route["points"]), 16)
        self.assertEqual(route["points"][0], "Botanical Garden (R1)")
        self.assertEqual(route["points"][4], "Ek Murti Chowk")
        self.assertEqual(route["points"][-2], "P3 Gol Chakkar")
        self.assertEqual(route["points"][-1], "Kasna Village (R1)")
        self.assertEqual(route["unverified_from_leg"], 14)
        self.assertEqual(len(route["road_legs"]), 15)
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

    def test_kasna_terminal_is_identical_in_both_directions(self):
        up = next(r for r in ds.ROUTES if r["id"] == "N-R01-BOTANICAL-OUT")
        down = next(r for r in ds.ROUTES if r["id"] == "N-R01-KASNA-RETURN")
        self.assertEqual(up["road_legs"][-1][-1], down["road_legs"][0][0])
        self.assertEqual(ds.LANDMARKS[up["points"][-1]], ds.LANDMARKS[down["points"][0]])


if __name__ == "__main__":
    unittest.main()
