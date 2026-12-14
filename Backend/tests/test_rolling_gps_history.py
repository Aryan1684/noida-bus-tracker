import sqlite3
import time
import unittest
from unittest.mock import patch
from services import gps_service as gps
from services import ml_prediction_service as ml
from services.history_config import GPS_HISTORY_SECONDS, GPS_ARCHIVE_SECONDS

class RollingHistoryTests(unittest.TestCase):
    def test_keep_all_recent_fixes_and_expire_inactive_bus(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE bus_positions(bus_id TEXT,event_time REAL)")
        now = 100000
        db.executemany("INSERT INTO bus_positions VALUES (?,?)", [("busy",now-i) for i in range(500)]+[("inactive",now-GPS_ARCHIVE_SECONDS-1)])
        with patch.object(ml,"DATABASE_URL",None):
            ml._prune_positions(db,now=now)
        self.assertEqual(db.execute("SELECT count(*) FROM bus_positions").fetchone()[0],500)

    def test_hydration_preserves_real_fixes_without_point_limit(self):
        now=time.time()
        points=[dict(time=now-i, latitude=28.5, longitude=77.4, speed=20) for i in range(500)]
        with patch.object(gps,"_direct_history",{}):
            gps.merge_persisted_history({"BUS":points})
            self.assertEqual(len(gps.get_direct_bus_histories(["BUS"])["BUS"]),500)
            self.assertEqual(len(gps.get_direct_bus_histories(["BUS"],limit=2)["BUS"]),2)

    def test_four_hour_retention_and_separate_live_window(self):
        from services.history_config import GPS_HISTORY_MINUTES, LIVE_HISTORY_MINUTES, ROUTE_PREDICTION_MINUTES
        self.assertEqual(GPS_HISTORY_MINUTES,240)
        self.assertEqual(ROUTE_PREDICTION_MINUTES,240)
        self.assertEqual(LIVE_HISTORY_MINUTES,45)
        db=sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE bus_positions(bus_id TEXT,event_time REAL)")
        now=100000
        db.executemany("INSERT INTO bus_positions VALUES (?,?)",[("recent",now-3*3600),("boundary",now-30*3600),("expired",now-30*3600-1)])
        with patch.object(ml,"DATABASE_URL",None):
            ml._prune_positions(db,now=now)
        self.assertEqual({r[0] for r in db.execute("SELECT bus_id FROM bus_positions")},{"recent","boundary"})
