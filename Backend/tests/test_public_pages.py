from tempfile import TemporaryDirectory
from unittest.mock import patch
import unittest
from pathlib import Path
from services import analytics_service as analytics


class PublicPageTests(unittest.TestCase):
    def test_all_public_pages_have_one_canonical_event_source(self):
        pages = set()
        for path in (Path(__file__).resolve().parents[2] / "frontend").glob("*.html"):
            text = path.read_text()
            if path.name == "admin.html" or path.name.startswith("google"):
                self.assertNotIn("analytics.js?", text)
                continue
            page = "/nearby.html" if path.name == "index.html" else "/" + path.name
            self.assertIn(f'data-analytics-path="{page}"', text)
            self.assertEqual(text.count("analytics.js?"), 1, page)
            pages.add(page)
        # The cross-site preview has a virtual analytics path set by embed.js.
        embed = (Path(__file__).resolve().parents[2] / "frontend/embed.js").read_text()
        self.assertIn('root.dataset.analyticsPath = "/embedded.html"', embed)
        self.assertEqual(pages | {"/embedded.html"}, set(analytics.PUBLIC_PAGES))

    def test_support_repeat_visits_and_platforms(self):
        def row(path, visitor="a", event="page_view", source="web"):
            return dict(path=path, visitor_id=visitor, event_name=event, source=source, event_time=0)
        rows = [row("/support"), row("/support.html?x=1"), row("/support/#top", "b"),
                row("/support.html", "c", "app_open", "installed_app"), row("/support", ""),
                row("/support", "d", "refresh"), row("/mobile", "e", "app_open", "android"),
                row("/admin"), row("/"), row("/index.html"), row("/nearby.html")]
        pages = {page["name"]: page for page in analytics._page_activity(rows)}
        self.assertEqual(pages["Support"]["views"], 5)
        self.assertEqual(pages["Support"]["visitors"], 3)
        self.assertEqual(pages["Nearby Buses"]["views"], 3)
        self.assertEqual(pages["Fleet Map"]["views"], 0)
        self.assertEqual(sum(p["views"] for p in pages.values()), 8)
        events = analytics._platform_event_activity(rows[:2], limit=1)
        self.assertEqual(events["recent_events_by_platform"]["web"][0]["page_name"], "Support")

    def test_simple_mode_counts_visits_once_per_display(self):
        rows = [dict(path=path, visitor_id=visitor, event_name=event, source=source)
                for path, visitor, event, source in [
                    ("/simple.html", "a", "page_view", "web"),
                    ("/simple#trip", "a", "page_view", "web"),
                    ("/simple.html", "b", "app_open", "installed_app"),
                    ("/simple.html", "b", "click", "web"),
                ]]
        simple = next(p for p in analytics._page_activity(rows) if p["path"] == "/simple.html")
        self.assertEqual((simple["views"], simple["visitors"]), (3, 2))

    def test_dashboard_reads_saved_visits(self):
        with TemporaryDirectory() as directory, patch.multiple(
            analytics, DATABASE_URL="", SQLITE_PATH=directory+"/events.db", _initialized=False
        ):
            for path, visitor in [("/support.html", "a"), ("/support", "a"), ("/support", "b")]:
                analytics._write_event("page_view", path=path, source="web", visitor_id=visitor)
            analytics._write_event("refresh", path="/support", source="web", visitor_id="a")
            data = analytics.dashboard(hours=24)
            support = data["page_activity"][0]
            self.assertEqual((support["name"], support["views"], support["visitors"]), ("Support", 3, 2))
            self.assertEqual(data["recent_events_by_platform"]["web"][0]["page_name"], "Support")
