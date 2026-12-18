import sqlite3
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from services import analytics_service as a

class PhoneModelVersionsTests(unittest.TestCase):
    def test_latest_running_version_and_model(self):
        db=sqlite3.connect(":memory:")
        db.execute("CREATE TABLE analytics_events (id INTEGER PRIMARY KEY, visitor_id TEXT, event_time TEXT, source TEXT, path TEXT, event_name TEXT, app_version TEXT, metadata TEXT)")
        db.executemany("INSERT INTO analytics_events VALUES (?, ?, ?, ?, ?, ?, ?, ?)",[
            (1,"a","2026-12-17T08:00:00Z","android","/mobile","first_open","2.1.15",'{"device_model":"RMX3853"}'),
            (2,"a","2026-12-17T09:00:00Z","android","/mobile","apk_download_clicked","2.1.15",'{"app_version":"2.1.16"}'),
            (3,"a","2026-12-17T10:00:00Z","android","/mobile","app_open","2.1.16",'{}'),
            (4,"a","2026-12-17T11:00:00Z","android","/mobile","app_heartbeat","",'{}'),
            (5,"b","2026-12-17T08:00:00Z","android","/mobile","first_open","2.1.15",'{"device_model":"RMX3853"}'),
            (6,"a","2026-12-17T11:01:00Z","web","/","page_view","9.0.0",'{}'),
        ])
        now=datetime(2026,12,17,12,tzinfo=timezone.utc)
        with patch.object(a,"DATABASE_URL",None),patch.object(a,"_init_db"),patch.object(a,"_connect",return_value=db):
            profiles=a._read_native_model_profiles(now)
        self.assertEqual(profiles,{"a":("RMX3853","2.1.16"),"b":("RMX3853","2.1.15")})
        self.assertEqual(a._group_mobile_versions(["a","a","b","c"], profiles),
                         {"2.1.16":{"a"}, "2.1.15":{"b"}, "Unknown":{"c"}})
        self.assertEqual(a._group_mobile_versions(["a"], profiles), {"2.1.16":{"a"}})
        first=[{"visitor_id":v,"event_time":"2026-12-17T08:00:00Z","metadata":{"device_model":"RMX3853"},"app_version":"2.1.15"} for v in ["a","b"]]
        rows=a._phone_model_stats(first,[("a","2026-12-17T11:00:00Z"),("b","2026-12-17T08:00:00Z")],now=now,profiles=profiles)
        self.assertEqual(rows[0]["name"],"realme GT 6T")
        self.assertEqual(rows[0]["count"],2)
        self.assertEqual(rows[0]["versions"],[{"version":"2.1.15","count":1},{"version":"2.1.16","count":1}])
