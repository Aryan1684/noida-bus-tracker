import time
import unittest
from unittest.mock import patch,Mock
from services import gps_service as gps
from services import forecast_training_service as f
import main

class ForecastSnapshotSyncTests(unittest.TestCase):
    def test_new_fix_published_with_forecast_without_enrichment(self):
        now=time.time()
        base=dict(bus_id="SYNC",depot_name="NOIDA ELECTRIC",latitude=28.5,speed=20,vehicle_status="live")
        model=Mock()
        model.predict.return_value=[(10,20)]
        with patch.object(gps,"_direct_history",{}),patch.object(f,"_model_cache",{"model":model,"feature_version":2}):
            rows=[dict(base,longitude=77.4+i*.0001,timestamp=now-180+i*30) for i in range(6)]
            first=gps.get_direct_live_buses(rows)[0]
            second=gps.get_direct_live_buses([dict(base,longitude=77.4006,timestamp=now)])[0]
            for bus in (first,second):
                self.assertTrue(bus["forecast_3m_available"])
                self.assertEqual(bus["forecast_3m"]["origin_fix_time"],bus["gps_fix_time"])
                self.assertEqual(bus["forecast_3m"]["target_fix_time"],bus["gps_fix_time"]+180)
            with patch("main.get_direct_snapshot_status",return_value={"state":"available"}),patch("main.get_cached_direct_live_buses",return_value=[second]),patch("main.get_noida_electric_buses",return_value=[first]):
                result=main._assemble_processed_buses()[0]
                self.assertEqual(result["forecast_3m"]["origin_fix_time"],second["gps_fix_time"])
                self.assertEqual(result["enrichment_status"],"pending")
            stale=dict(second,forecast_3m=first["forecast_3m"])
            with patch("main.get_direct_snapshot_status",return_value={"state":"available"}),patch("main.get_cached_direct_live_buses",return_value=[stale]),patch("main.get_noida_electric_buses",return_value=[]):
                self.assertFalse(main._assemble_processed_buses()[0]["forecast_3m_available"])
