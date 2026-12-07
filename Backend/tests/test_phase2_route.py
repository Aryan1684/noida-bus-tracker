import unittest
from services import direction_service as ds


class Phase2RouteTests(unittest.TestCase):
    def test_independent_up_down(self):
        up = next(r for r in ds.ROUTES if r["id"] == "N-R03-PHASE2-OUT")
        down = next(r for r in ds.ROUTES if r["id"] == "N-R03-PHASE2-RETURN")
        self.assertEqual(up["road_legs"][-1][-1], down["road_legs"][0][0])
        self.assertEqual(up["road_legs"][0][0], down["road_legs"][-1][-1])
        for route in (up, down):
            self.assertTrue(route["alignment_unverified"])
            self.assertEqual(len(route["road_legs"]), len(route["points"]) - 1)
            for i, leg in enumerate(route["road_legs"]):
                self.assertEqual(tuple(reversed(leg[0])), ds.LANDMARKS[route["points"][i]])
                self.assertEqual(tuple(reversed(leg[-1])), ds.LANDMARKS[route["points"][i+1]])
