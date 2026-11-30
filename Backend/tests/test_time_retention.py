import sqlite3
import unittest
from unittest.mock import patch

from services import ml_prediction_service as ml
from services import gps_service
from services import forecast_training_service as forecast
from services.history_config import GPS_HISTORY_SECONDS


class RetentionTests(unittest.TestCase):
    def test_prune_all_buses_by_age_not_count(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE bus_positions (bus_id TEXT, event_time REAL)")
        now = 100000
        points = [("busy", now - i) for i in range(500)]
        points += [("inactive", now - GPS_HISTORY_SECONDS - 1),
                   ("boundary", now - GPS_HISTORY_SECONDS),
                   ("future", now + 121)]
        db.executemany("INSERT INTO bus_positions VALUES (?, ?)", points)
        with patch.object(ml, "DATABASE_URL", None):
            ml._prune_positions(db, now=now)
        self.assertEqual(db.execute("SELECT COUNT(*) FROM bus_positions WHERE bus_id='busy'").fetchone()[0], 500)
        self.assertEqual(db.execute("SELECT bus_id FROM bus_positions WHERE bus_id!='busy'").fetchall(), [("boundary",)])

    def test_training_and_direct_history_use_same_time_window(self):
        self.assertEqual(forecast.LOOKBACK_SECONDS, GPS_HISTORY_SECONDS)
        self.assertEqual(gps_service.DIRECT_HISTORY_MAX_AGE_SECONDS, GPS_HISTORY_SECONDS)

    def test_direct_history_does_not_cap_busy_bus(self):
        now = 100000
        points = [{"time": now - 500 + i, "latitude": 28.5, "longitude": 77.4, "speed": 5} for i in range(500)]
        points.insert(0, {"time": now - GPS_HISTORY_SECONDS - 1})
        with patch.object(gps_service, "_direct_history", {"BUS": points}), patch.object(gps_service.time, "time", return_value=now):
            self.assertEqual(len(gps_service.get_direct_bus_histories(["BUS"])["BUS"]), 500)
            self.assertEqual(len(gps_service.get_direct_bus_histories(["BUS"], limit=2)["BUS"]), 2)
