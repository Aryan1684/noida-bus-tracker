import unittest
from unittest.mock import Mock, patch

from services import analytics_service as analytics


class AnalyticsBurstTests(unittest.TestCase):
    def test_connection_reused_across_queued_events(self):
        conn = Mock()
        payloads = [{"event_name": "page_view"}, {"event_name": "refresh"}]
        with patch.object(analytics, "DATABASE_URL", "configured"), \
             patch.object(analytics, "_init_db"), \
             patch.object(analytics, "_connect", return_value=conn) as connect, \
             patch.object(analytics, "_write_event") as write:
            analytics._write_event_batch(payloads)
        connect.assert_called_once()
        self.assertEqual(write.call_count, 2)
        self.assertTrue(all(c.kwargs["_connection"] is conn for c in write.call_args_list))
        conn.close.assert_called_once()

    def test_failed_event_rolls_back_and_next_event_proceeds(self):
        conn = Mock()
        with patch.object(analytics, "DATABASE_URL", "configured"), \
             patch.object(analytics, "_init_db"), \
             patch.object(analytics, "_connect", return_value=conn), \
             patch.object(analytics, "_write_event", side_effect=[ValueError(), True]) as write:
            analytics._write_event_batch([{"event_name": "page_view"}, {"event_name": "refresh"}])
        self.assertEqual(write.call_count, 2)
        conn.rollback.assert_called_once()
        conn.close.assert_called_once()


class PlatformActivityTests(unittest.TestCase):
    def test_independent_limits_and_counts(self):
        rows = [{"source": s, "event_name": "page_view", "event_time": i}
                for i,s in enumerate(["android","web","web","web","installed_app","unknown"])]
        result = analytics._platform_event_activity(rows, limit=2)
        recent = result["recent_events_by_platform"]
        self.assertEqual([r["time"] for r in recent["web"]], [3,2])
        self.assertEqual(len(recent["android"]), 1)
        self.assertEqual(len(recent["installed_app"]), 1)
        self.assertEqual(len(recent["other"]), 1)
        self.assertEqual(result["event_breakdown_by_platform"]["web"][0]["count"],3)

    def test_native_installation_evidence_deduplicates_ids_and_model_types(self):
        first = [{"visitor_id":"a","metadata":{"device_model":"M1"}},
                 {"visitor_id":"a","metadata":{"device_model":"M1"}},
                 {"visitor_id":"b","metadata":{"device_model":"M1"}},
                 {"visitor_id":"c","metadata":{}},
                 {"visitor_id":"","metadata":{"device_model":"M2"}}]
        result = analytics._installation_evidence(first,[("a",None),("d",None),("d",None),("",None)])
        self.assertEqual(result["observed_installations_all_time"],4)
        self.assertEqual(result["model_reported_installations_all_time"],2)

    def test_activity_only_model_counted_once(self):
        activity = [("a", "2026-12-01T08:00:00Z")] * 2
        profiles = {"a": ("TECNO CG7", "2.1.16")}
        result = analytics._installation_evidence([], activity, profiles)
        self.assertEqual(result["activity_only_installations"], 1)
        self.assertEqual(result["model_reported_installations_all_time"], 1)
        self.assertEqual(analytics._phone_model_stats([], activity, profiles=profiles)[0]["count"], 1)
