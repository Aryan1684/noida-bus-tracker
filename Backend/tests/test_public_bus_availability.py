import unittest
import time
from unittest.mock import patch
from fastapi import HTTPException
import main

RAW = dict(bus_id="N1", depot_name="NOIDA ELECTRIC", fuel_type="EV",
           latitude=28.5, longitude=77.4, timestamp="current")


class BusAvailabilityTests(unittest.TestCase):
    @patch("main.refresh_noida_electric_buses", side_effect=AssertionError("request must not refresh"))
    @patch("main.get_noida_electric_buses", return_value=[])
    @patch("main.get_cached_direct_live_buses", return_value=[RAW])
    @patch("main.get_direct_snapshot_status", return_value={"state": "available"})
    def test_direct_snapshot_served_without_processed_data(self, *_):
        self.assertEqual(main.get_processed_buses()[0]["enrichment_status"], "pending")

    @patch("main.get_noida_electric_buses", return_value=[dict(RAW, timestamp="old")])
    @patch("main.get_cached_direct_live_buses", return_value=[RAW])
    @patch("main.get_direct_snapshot_status", return_value={"state": "available"})
    def test_newer_direct_fix_wins(self, *_):
        self.assertEqual(main.get_processed_buses()[0]["timestamp"], "current")

    def test_completed_enrichment_for_same_fix_is_published(self):
        now=time.time()
        forecast=dict(latitude=28.51,longitude=77.41,origin_fix_time=now,
                      origin_latitude=RAW["latitude"],origin_longitude=RAW["longitude"],target_fix_time=now+180)
        raw=dict(RAW,timestamp=now,gps_fix_time=now,forecast_3m=forecast,forecast_3m_available=True)
        processed=dict(raw,enrichment_status="complete",forecast_3m={"latitude":1,"longitude":2})
        with patch("main.get_direct_snapshot_status",return_value={"state":"available"}),patch("main.get_cached_direct_live_buses",return_value=[raw]),patch("main.get_noida_electric_buses",return_value=[processed]):
            bus=main.get_processed_buses()[0]
        self.assertEqual(bus["enrichment_status"],"complete")
        self.assertEqual(bus["latitude"],RAW["latitude"])
        self.assertTrue(bus["forecast_3m_available"])
        self.assertEqual(bus["forecast_3m"],forecast)

    @patch("main.refresh_noida_electric_buses", side_effect=AssertionError("request must not refresh"))
    @patch("main.get_cached_direct_live_buses", return_value=[])
    @patch("main.get_direct_snapshot_status", return_value={"state": "warming", "snapshot_age_seconds": None})
    def test_warming_returns_503_without_waiting(self, *_):
        with self.assertRaises(HTTPException) as raised:
            main.get_processed_buses()
        self.assertEqual(raised.exception.status_code, 503)

    @patch("main._enrich_nearby_buses_with_history", side_effect=AssertionError("public requests must not run enrichment"))
    @patch("main.get_processed_buses", return_value=[dict(RAW, enrichment_status="pending")])
    @patch("main.get_direct_snapshot_status", return_value={"state": "available"})
    def test_nearby_gps_survives_prediction_failure(self, _status, _buses, enrich):
        response = main.get_nearby_buses(lat=28.5, lon=77.4, radius=5)
        self.assertEqual(response["count"], 1)
        self.assertTrue(response["enrichment_pending"])
        enrich.assert_not_called()
        self.assertEqual(response["buses"][0]["depot_name"], "NOIDA ELECTRIC")
