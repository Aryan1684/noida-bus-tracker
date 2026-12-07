import unittest
from services import direction_service as ds


class JewarRouteTests(unittest.TestCase):
    def test_independent_return_has_shared_airport_endpoint(self):
        up = next(r for r in ds.ROUTES if r["id"] == "R2-JEWAR-OUT")
        down = next(r for r in ds.ROUTES if r["id"] == "R2-JEWAR-RETURN")
        self.assertEqual(up["road_legs"][-1][-1], down["road_legs"][0][0])
        self.assertTrue(down["alignment_unverified"])
        self.assertEqual(len(down["points"]), 15)
        self.assertEqual(len(down["road_legs"]), 14)
        for i, leg in enumerate(down["road_legs"]):
            self.assertEqual(tuple(reversed(leg[0])), ds.LANDMARKS[down["points"][i]])
            self.assertEqual(tuple(reversed(leg[-1])), ds.LANDMARKS[down["points"][i+1]])
        self.assertNotIn("Ek Murti", " ".join(down["points"]))
