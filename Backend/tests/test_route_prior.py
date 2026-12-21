import unittest
from unittest.mock import patch

from services import direction_service as direction
from services import route_observations as obs


class RoutePreferenceTests(unittest.TestCase):
    now = 1800000000

    def samples(self, route, days=4, provisional=0):
        return [(self.now - day*86400 - slot*600, route, "matched", provisional)
                for day in range(days) for slot in range(12)]

    def test_evidence_thresholds(self):
        a = self.samples("A")
        for items in (a[:17], a[:24], a+self.samples("B"), self.samples("A", provisional=1),
                      a+[(self.now, None, "shared_corridor", 0)]*150):
            self.assertEqual(obs._preference(items, self.now)["history_bonus"], 0)
        self.assertEqual(obs._preference(a, self.now+4*86400)["history_bonus"], 0)
        self.assertEqual(obs._preference(a, self.now)["history_bonus"], 1.2)
        self.assertAlmostEqual(obs._preference(a+self.samples("B", 2), self.now)["history_bonus"], .4)

    def test_cache_refresh_and_expiry(self):
        rows = [("BUS", *s) for s in self.samples("B")]
        data = obs.summarize(rows, self.now, self.now-4*86400, "v", ["B"])
        with patch.object(obs, "_preferences", (0, {})), patch.object(obs, "_next_refresh", 0), \
                patch.object(obs, "report", return_value=data) as report, patch.object(obs.time, "time") as clock:
            clock.return_value = self.now
            obs.refresh_preferences()
            obs.refresh_preferences()
            report.assert_called_once()
            self.assertEqual(obs.preference(" bus "), ("B", 1.2))
            self.assertEqual(obs.preference("other"), (None, 0))
            clock.return_value += 7201
            self.assertEqual(obs.preference("BUS"), (None, 0))

    def test_tie_and_live_override(self):
        routes = [dict(id=r, catalog_id=r, name=r, points=["Sector 52", "Sector 62"],
                       terminal=r, buses=["BUS"]) for r in ("A", "B")]
        def predict():
            return direction.get_route_prediction("BUS", 28.58, 77.36, 0)
        with patch.object(direction, "ROUTES", routes), patch.object(direction, "nearest_segment") as segment, \
                patch.object(obs, "preference", return_value=("B", 1.2)), patch.object(direction, "_route_context") as context:
            context.return_value = ({}, {})
            segment.side_effect = lambda *args: {"distance": .01, "bearing": 0}
            result = predict()
            self.assertEqual(result["route_id"], "B")
            self.assertIsNone(result["likely_destination"])
            context.return_value = ({}, {"A": 1})
            self.assertEqual(predict()["route_id"], "A")
            context.return_value = ({}, {})
            segment.side_effect = [{"distance": .01, "bearing": 0}, {"distance": .01, "bearing": 20}]
            self.assertEqual(predict()["route_id"], "A")
            routes[1]["buses"] = []
            segment.side_effect = lambda *args: {"distance": .01, "bearing": 0}
            self.assertEqual(predict()["route_id"], "A")
            context.return_value = ({}, {"B": 2})
            self.assertEqual(predict()["route_id"], "B")
