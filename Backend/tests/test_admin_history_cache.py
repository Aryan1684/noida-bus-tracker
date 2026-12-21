import unittest
from unittest.mock import patch
from services import route_observations as obs


class AdminHistoryCacheTests(unittest.TestCase):
    def test_cache_expires_and_failures_are_retried(self):
        data = {"buses": [{"verified_slots": 4, "history_bonus": 0, "observed_slots": 8}]}
        with patch.object(obs, "_admin_snapshot", None), patch.object(obs.time, "monotonic") as clock, \
                patch.object(obs, "report", side_effect=[RuntimeError(), data, {"buses": []}]) as read:
            clock.return_value = 100
            obs.warm_admin_report()
            self.assertEqual(obs.admin_report(), data)
            self.assertEqual(obs.admin_report(), data)
            self.assertEqual(read.call_count, 2)
            clock.return_value = 221
            self.assertEqual(obs.admin_report()["buses"], [])
            read.assert_called_with(read_only=True)
