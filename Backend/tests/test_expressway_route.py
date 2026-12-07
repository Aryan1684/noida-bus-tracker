import unittest
from services import direction_service as ds


class ExpresswayRouteTests(unittest.TestCase):
    def test_directional_road_legs(self):
        up = next(r for r in ds.ROUTES if r["id"] == "N-R02-ADVANT-OUT")
        down = next(r for r in ds.ROUTES if r["id"] == "N-R02-ADVANT-RETURN")
        self.assertEqual(up["road_legs"][-1][-1], down["road_legs"][0][0])
        self.assertEqual(up["road_legs"][0][0], down["road_legs"][-1][-1])
        for route in (up, down):
            self.assertTrue(route["alignment_unverified"])
            self.assertEqual(len(route["points"]), 6)
            self.assertEqual(len(route["road_legs"]), 5)
            self.assertNotIn("Ek Murti", " ".join(route["points"]))
            for i, leg in enumerate(route["road_legs"]):
                self.assertEqual(tuple(reversed(leg[0])), ds.LANDMARKS[route["points"][i]])
                self.assertEqual(tuple(reversed(leg[-1])), ds.LANDMARKS[route["points"][i+1]])
