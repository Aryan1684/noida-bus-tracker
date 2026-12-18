import unittest
from services import seasonal_config as s
class SeasonalConfigTests(unittest.TestCase):
    def test_defaults_and_disable(self):
        self.assertEqual(len(s.experience()["events"]),2)
        self.assertEqual(s.experience([])["events"],[])
    def test_reject_invalid_and_overlap(self):
        e=s.experience()["events"][0]
        for bad in ({**e,"color":"url(foo)"},{**e,"start":"2026-12-17T00:00:00"},{**e,"effect":"script"},{**e,"end":e["start"]}):
            with self.assertRaises(ValueError): s.validate_events([bad])
        with self.assertRaises(ValueError): s.validate_events([e,{**e,"id":"another"}])
