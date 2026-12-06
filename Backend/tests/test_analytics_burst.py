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
