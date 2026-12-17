import unittest
from datetime import datetime,timezone
from services.analytics_service import installation_activity_summary,ALLOWED_EVENTS,_distribution_activity

class InstallationActivityTest(unittest.TestCase):
    def test_unique_ids_and_ist_boundary(self):
        now=datetime(2026,12,17,19,0,tzinfo=timezone.utc)
        first=[{"visitor_id":"a","event_time":"2026-12-17T18:40:00+00:00"},{"visitor_id":"a","event_time":"2026-12-17T18:45:00+00:00"},{"visitor_id":"b","event_time":"2026-12-16T18:40:00+00:00"},{"visitor_id":"c","event_time":"2026-11-01T00:00:00+00:00"}]
        activity=[("a","2026-12-17T18:58:00+00:00"),("a","2026-12-17T18:56:00+00:00"),("b","2026-12-17T18:35:00+00:00"),("c","2026-11-01T00:00:00+00:00"),("future","2026-12-19T00:00:00+00:00")]
        result=installation_activity_summary(first,activity,now)
        self.assertEqual(result["daily_active_installations"],2)
        self.assertEqual(result["monthly_active_installations"],2)
        self.assertEqual(result["recently_active_installations"],1)
        self.assertEqual(result["new_installations_today"],1)
        self.assertIn("app_heartbeat",ALLOWED_EVENTS)

    def test_build_channel_counts_distinct_installations(self):
        rows=[{"visitor_id":"a","event_time":"2026-12-17T12:00:00Z","metadata":{"distribution_channel":"phonepe"}},{"visitor_id":"a","event_time":"2026-12-17T11:00:00Z","metadata":{"distribution_channel":"website"}},{"visitor_id":"b","event_time":"2026-12-17T12:00:00Z","metadata":{}},{"visitor_id":"c","event_time":"2026-12-17T12:00:00Z","metadata":{"distribution_channel":"play"}}]
        counts={row["name"]:row["count"] for row in _distribution_activity(rows)}
        self.assertEqual(counts,{"Website APK build":0,"PhonePe build":1,"Play Store build":1,"Earlier / unknown build":1})
