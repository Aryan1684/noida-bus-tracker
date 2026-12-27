import time
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
from services import gps_backup as backup
from services.gps_service import get_direct_live_buses


class BackupTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(backup.app)
        self.enterContext(patch.object(backup, "_snapshot", ()))
        self.enterContext(patch.object(backup, "_last_success", 0))
        self.enterContext(patch.object(backup, "_retry_at", 0))

    def test_no_forecast_or_history_and_original_fixes(self):
        now = int(time.time())
        row = dict(bus_id="TEST", depot_name="NOIDA ELECTRIC", latitude=28.51,
                   longitude=77.41, timestamp=now, speed=12)
        with patch("services.gps_service._record_direct_history", side_effect=AssertionError):
            rows = get_direct_live_buses([row, dict(row, timestamp=now-30),
                dict(row,bus_id="OTHER",depot_name="OTHER"),dict(row,bus_id="OLD",timestamp=now-121)],
                gps_only=True)
        with patch.object(backup,"collect",return_value=rows) as collect:
            for _ in range(2):
                res = self.client.get("/api/gps-backup",headers={"Origin":"https://noidabus.netlify.app"})
                self.assertEqual(res.headers["access-control-allow-origin"],"https://noidabus.netlify.app")
                self.assertEqual(res.json()["count"],1)
                self.assertEqual(res.json()["buses"][0]["gps_fix_time"],now)
                self.assertFalse(res.json()["prediction_enabled"])
            collect.assert_called_once()
            with patch.object(backup.time,"time",return_value=now+121):
                self.assertEqual(self.client.get("/api/buses").status_code,503)

    def test_outage_is_not_empty_fleet(self):
        with patch.object(backup,"collect",side_effect=RuntimeError) as collect:
            self.assertEqual(self.client.get("/api/health").json()["mode"],"gps-only")
            for _ in range(2):
                self.assertEqual(self.client.get("/api/gps-backup").status_code,503)
            collect.assert_called_once()
            self.assertEqual(self.client.post("/api/gps-backup").status_code,405)
