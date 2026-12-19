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

    def test_support_available_even_without_seasonal_events(self):
        active = [slot for slot in s.experience([])["slots"] if slot["enabled"]]
        self.assertEqual([(slot["kind"], slot["path"]) for slot in active], [("support", "support.html")])

    def test_support_configuration_matches_bundles(self):
        import json
        from pathlib import Path
        root = Path(__file__).resolve().parents[2]
        for name in ("frontend/app-experience.json", "mobile/assets/app-experience.json"):
            self.assertEqual(json.loads((root / name).read_text())["slots"], s.experience()["slots"])
        self.assertIn("Sygil", s.experience()["slots"][0]["body"])

    def test_legacy_recovery_and_explicit_deletion(self):
        paused = s.schedule([])
        self.assertFalse(paused["enabled"])
        self.assertEqual(len(s.admin_schedule(paused)["events"]), 2)
        self.assertEqual(s.public_schedule(paused)["events"], [])
        self.assertEqual(s.public_schedule(s.schedule(None)), s.experience())
        self.assertEqual(s.public_schedule(s.schedule(s.DEFAULT["events"])), s.experience())
        deleted = s.schedule({"enabled": False, "events": []})
        self.assertEqual(s.schedule(deleted)["events"], [])
        self.assertEqual(len(s.admin_schedule(deleted)["defaults"]), 2)

    def test_independent_switches_survive_round_trip(self):
        import json
        config = s.schedule(None)
        config["events"][0]["enabled"] = False
        config["enabled"] = False
        saved = s.schedule(json.loads(json.dumps(config)))
        self.assertEqual(s.public_schedule(saved)["events"], [])
        saved["enabled"] = True
        public = s.public_schedule(saved)
        self.assertEqual(public["events"], s.experience()["events"][1:])
        self.assertEqual(public["slots"], s.DEFAULT["slots"])
        self.assertEqual(len(saved["events"]), 2)
        saved["events"][0]["enabled"] = "false"
        with self.assertRaises(ValueError):
            s.schedule(saved)
