import sqlite3
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from services import analytics_service as analytics


class AudienceDownloadTests(unittest.TestCase):
    def test_download_event_is_allowed(self):
        self.assertIn('apk_download_clicked', analytics.ALLOWED_EVENTS)

    def test_distinct_active_ids_and_download_clicks(self):
        db = sqlite3.connect(":memory:")
        db.execute("""CREATE TABLE analytics_events (
            event_time TEXT, source TEXT, path TEXT, visitor_id TEXT, event_name TEXT, metadata TEXT DEFAULT '{}')""")
        now = datetime(2026, 12, 8, 10, tzinfo=timezone.utc)
        today = "2026-12-08T09:00:00+00:00"
        old = "2026-12-01T09:00:00+00:00"
        db.executemany("INSERT INTO analytics_events (event_time, source, path, visitor_id, event_name) VALUES (?, ?, ?, ?, ?)", [
            (today, "web", "/", "web-1", "page_view"),
            (today, "installed_app", "/", "web-1", "app_open"),
            (today, "web", "/", "web-2", "apk_download_clicked"),
            (today, "web", "/downloads", None, "apk_download_requested"),
            (today, "web", "/", "web-2", "apk_download_clicked"),
            (today, "android", "/mobile", "app-1", "app_open"),
            (today, "android", "/mobile/fleet", "app-1", "fleet_map_opened"),
            (today, "android", "/fleet.html", "duplicate-webview", "page_view"),
            (today, "web", "/", "demand-only", "location_demand"),
            (today, "web", "/", "", "page_view"),
            (old, "web", "/", "old-visitor", "apk_download_clicked"),
            ("2026-12-09T09:00:00+00:00", "web", "/", "future", "apk_download_clicked"),
        ])
        with patch.object(analytics, "DATABASE_URL", None), patch.object(analytics, "_init_db"), patch.object(analytics, "_connect", return_value=db):
            summary = analytics.audience_download_summary(hours=24, now=now)
        self.assertEqual(summary["website_active"], 2)
        self.assertEqual(summary["android_active"], 1)
        self.assertEqual(summary["apk_download_clicks"], 2)
        self.assertEqual(summary["unique_download_visitors"], 1)
        self.assertEqual(summary["apk_download_clicks_all_time"], 3)
        self.assertEqual(summary["apk_download_handoffs_all_time"], 1)
        self.assertEqual(summary["unique_download_visitors_all_time"], 2)
        self.assertEqual(summary["download_versions"], [{"version": "unknown", "clicks": 3, "unique_visitors": 2}])
        self.assertEqual(summary["first_download_event_at"], old)
        self.assertEqual(summary["download_measurement"], "tracked_link_clicks_not_completed_downloads")
