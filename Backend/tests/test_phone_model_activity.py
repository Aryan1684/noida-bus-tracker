import sqlite3
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from services import analytics_service as analytics


class PhoneModelActivityTests(unittest.TestCase):
    def test_names_and_activity(self):
        now = datetime(2026, 12, 8, 10, tzinfo=timezone.utc)
        def opened(visitor, code, time="2026-12-01T09:00:00Z"):
            return {"visitor_id": visitor, "event_time": time, "metadata": {"device_model": code}}
        rows = [
            opened("a", "RMX3853"), opened("a", "SM-M146B", "2026-11-01T09:00:00Z"),
            opened("b", "rmx3853"), opened("c", "SM-M146B/DS"),
            opened("d", "UNLISTED-X"), opened("e", "TECNO CG7"),
        ]
        activity = [("a", "2026-12-08T09:00:00Z"), ("b", "2026-12-02T09:00:00Z"),
                    ("c", "2026-12-08T08:00:00Z"), ("unknown", "2026-12-08T07:00:00Z")]
        models = {r["name"]: r for r in analytics._phone_model_stats(rows, activity, hours=24, now=now)}
        self.assertEqual(models["realme GT 6T"]["count"], 2)
        self.assertEqual(models["realme GT 6T"]["active_users"], 1)
        self.assertEqual(models["realme GT 6T"]["last_active_at"], "2026-12-08T09:00:00+00:00")
        self.assertEqual(models["Samsung Galaxy M14 5G"]["count"], 1)
        self.assertEqual(models["UNLISTED-X"]["active_users"], 0)
        self.assertIsNone(models["TECNO Camon 17P"]["last_active_at"])
        self.assertEqual(models["Unknown model"]["count"], 1)
        self.assertEqual(models["Unknown model"]["active_users"], 1)

    def test_native_last_seen_excludes_webview_and_demand(self):
        conn = sqlite3.connect(":memory:")
        conn.execute("CREATE TABLE analytics_events (visitor_id TEXT, event_time TEXT, source TEXT, path TEXT, event_name TEXT)")
        conn.executemany("INSERT INTO analytics_events VALUES (?,?,?,?,?)", [
            ("a", "2026-12-08T09:00:00+05:30", "android", "/mobile", "app_open"),
            ("a", "2026-12-08T04:00:00Z", "android", "/mobile/fleet", "fleet_map_opened"),
            ("a", "2026-12-08T10:00:00Z", "android", "/fleet.html", "page_view"),
            ("b", "2026-12-08T10:00:00Z", "android", "/mobile", "location_demand"),
            ("c", "2026-12-08T10:00:00Z", "web", "/", "page_view"),
        ])
        with patch.object(analytics, "DATABASE_URL", None), patch.object(analytics, "_init_db"), patch.object(analytics, "_connect", return_value=conn):
            activity = analytics._read_native_model_activity()
        self.assertEqual(len(activity), 1)
        self.assertEqual(activity[0][0], "a")
        self.assertEqual(analytics._parse_time(activity[0][1]), datetime(2026, 12, 8, 4, tzinfo=timezone.utc))
