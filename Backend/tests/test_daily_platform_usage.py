import sqlite3
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from services import analytics_service


class DailyPlatformUsageTests(unittest.TestCase):
    def test_deduplication_midnight_platforms_and_missing_ids(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "analytics.sqlite3"
            with sqlite3.connect(db) as conn:
                conn.execute("""CREATE TABLE analytics_events (
                    event_time TEXT, event_name TEXT, visitor_id TEXT,
                    source TEXT, path TEXT, session_id TEXT
                )""")
                conn.executemany("INSERT INTO analytics_events VALUES (?, ?, ?, ?, ?, ?)", [
                    ("2026-12-02T18:29:59+00:00", "page_view", "web-a", "web", "/", "old"),
                    ("2026-12-02T18:30:00+00:00", "page_view", "web-a", "web", "/", "s1"),
                    ("2026-12-03T01:00:00+00:00", "page_view", "web-a", "web", "/nearby.html", "s2"),
                    ("2026-12-03T02:00:00+00:00", "app_open", "web-a", "installed_app", "/", "s3"),
                    ("2026-12-03T02:01:00+00:00", "page_view", "web-b", "web", "/", "s4"),
                    ("2026-12-03T03:00:00+00:00", "app_open", "native-a", "android", "/mobile", "s5"),
                    ("2026-12-03T04:00:00+00:00", "app_open", "native-a", "android", "/mobile", "s6"),
                    ("2026-12-03T05:00:00+00:00", "fleet_map_opened", "native-a", "android", "/mobile/fleet", "s7"),
                    ("2026-12-03T05:01:00+00:00", "page_view", "webview-a", "android", "/fleet.html", "s8"),
                    ("2026-12-03T06:00:00+00:00", "refresh", "native-b", "android", "/mobile", "s9"),
                    ("2026-12-03T06:00:00+00:00", "page_view", "", "web", "/", "legacy1"),
                    ("2026-12-03T06:00:00+00:00", "page_view", None, "web", "/", "legacy2"),
                    ("2026-12-03T06:00:00+00:00", "location_demand", "consent-only", "web", "/", "s10"),
                    ("2026-12-03T06:00:00+00:00", "search_area_demand", "search-only", "web", "/", "s11"),
                    ("2026-12-03T13:00:00+00:00", "page_view", "future", "web", "/", "s12"),
                ])
            with patch.object(analytics_service, "DATABASE_URL", ""), \
                 patch.object(analytics_service, "_init_db"), \
                 patch.object(analytics_service, "_connect", side_effect=lambda: sqlite3.connect(db)):
                result = analytics_service._daily_platform_usage(
                    now=datetime(2026, 12, 3, 12, tzinfo=timezone.utc)
                )
            self.assertEqual(result["timezone"], "Asia/Kolkata")
            self.assertEqual(len(result["days"]), 30)
            self.assertEqual(result["days"][-1], {"date": "2026-11-04", "website": 0, "android": 0})
            self.assertEqual(result["days"][:3], [
                {"date": "2026-12-03", "website": 2, "android": 2},
                {"date": "2026-12-02", "website": 1, "android": 0},
                {"date": "2026-12-01", "website": 0, "android": 0},
            ])


if __name__ == "__main__":
    unittest.main()
