import unittest
from unittest.mock import patch
from services.analytics_service import demand_cells_by_platform, record_location_demand


class DemandTests(unittest.TestCase):
    def test_split_deduplicate_and_preserve_legacy(self):
        def event(source, visitor, name="location_demand"):
            return dict(event_name=name, source=source, visitor_id=visitor,
                        coarse_lat=28.55, coarse_lon=77.35)
        result = demand_cells_by_platform([
            event("web", "a"), event("web", "a"), event("web", "b"),
            event("android", "a"), event("web", "c", "location_shared"),
            event("web", None),
        ])
        self.assertEqual(result["web"], [])
        self.assertEqual(result["app"], [])

    def test_three_distinct_identifiers_per_cell_and_platform(self):
        def row(source, visitor, lat=28.55):
            return dict(event_name="location_demand", source=source, visitor_id=visitor, coarse_lat=lat, coarse_lon=77.35)
        result = demand_cells_by_platform([
            row("web","a"), row("web","b"), row("web","c"), row("web","a"),
            row("android","a"), row("ios","a"), row("installed_app","b"),
            row("web","d",28.60), row("web","e",28.60),
        ])
        self.assertEqual(result["web"], [{"latitude":28.55,"longitude":77.35,"shares":3}])
        self.assertEqual(result["app"], [])
        result = demand_cells_by_platform([row("android","a"),row("ios","b"),row("installed_app","c")])
        self.assertEqual(result["app"][0]["shares"],3)

    @patch("services.analytics_service._write_event", return_value=True)
    def test_coarse_only(self, write):
        self.assertTrue(record_location_demand(28.534123, 77.394567,
                                               visitor_id="a", source="web"))
        self.assertEqual(write.call_args.kwargs["coarse_lat"], 28.55)
        self.assertEqual(write.call_args.kwargs["coarse_lon"], 77.4)
        self.assertFalse(record_location_demand(28.5, 77.4, visitor_id="", source="web"))
        self.assertEqual(write.call_count, 1)
