import unittest
from unittest.mock import patch
from services.analytics_service import record_search_area, search_cells_by_platform

class SearchAreaTests(unittest.TestCase):
    @patch("services.analytics_service._write_event", return_value=True)
    def test_no_identifiers_or_precise_coordinates(self, write):
        self.assertTrue(record_search_area(28.53123,77.38123,source="web"))
        write.assert_called_once_with("search_area_demand",source="web",coarse_lat=28.55,coarse_lon=77.4)
        self.assertFalse(record_search_area(100,77.4,source="web"))
    def test_searches_are_counts_not_gps_visitors(self):
        search=dict(event_name="search_area_demand",source="web",coarse_lat=28.55,coarse_lon=77.4)
        groups=search_cells_by_platform([search,search,{**search,"source":"android"},{**search,"event_name":"location_demand"},{**search,"visitor_id":"unexpected"}])
        self.assertEqual(groups["web"][0]["shares"],2)
        self.assertEqual(groups["app"][0]["shares"],1)

    @patch("services.analytics_service._event_worker")
    @patch("services.analytics_service._event_queue")
    def test_legacy_place_labels_do_not_enter_queue(self, queue, worker):
        from services.analytics_service import record_event
        self.assertTrue(record_event("place_search", visitor_id="example",
                                     metadata={"place":"Example stop"}))
        self.assertEqual(queue.put_nowait.call_args.args[0]["metadata"], {})

    def test_old_labels_are_absent_from_recent_activity_and_area_ranking(self):
        from services.analytics_service import _platform_event_activity, _top_search_areas
        legacy = dict(event_name="place_search", source="web", event_time="2026-12-01",
                      metadata={"place":"Example stop"})
        activity = _platform_event_activity([legacy])
        self.assertNotIn("Example stop", str(activity))
        cell = dict(event_name="search_area_demand", source="web", coarse_lat=28.55, coarse_lon=77.4)
        groups = search_cells_by_platform([legacy, cell, {**cell,"source":"android"}])
        self.assertEqual(_top_search_areas(groups), [{"name":"28.55, 77.40","count":2}])
