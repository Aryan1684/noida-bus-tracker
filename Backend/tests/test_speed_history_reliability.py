import time
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from services import gps_service as gps
from services.gps_timestamp import parse_gps_timestamp
import main

class SpeedHistoryReliability(unittest.TestCase):
    def test_epoch_formats(self):
        now=1760000000
        for value in (now,str(now),now*1000,str(now*1000),now*1000000):
            self.assertEqual(parse_gps_timestamp(value,now),now)
        self.assertIsNone(parse_gps_timestamp("invalid",now))

    def test_multiple_packets_for_same_bus_retained(self):
        now=time.time()
        raw=dict(bus_id="HISTORY-REAL",depot_name="NOIDA ELECTRIC",latitude=28.5,longitude=77.4,speed=42)
        with patch.object(gps,"_direct_history",{}):
            gps.get_direct_live_buses([dict(raw,timestamp=int(now-60)),dict(raw,timestamp=int(now),speed=43)])
            self.assertEqual(len(gps.get_direct_bus_histories(["HISTORY-REAL"])["HISTORY-REAL"]),2)

    def test_current_valid_packet_survives_empty_history(self):
        now=time.time()
        raw=dict(bus_id="HISTORY-REAL",depot_name="NOIDA ELECTRIC",latitude=28.5,longitude=77.4,speed=42,speed_valid=True,vehicle_status="live",timestamp=now)
        with patch("main.get_direct_snapshot_status",return_value={"state":"available"}),patch("main.get_cached_direct_live_buses",return_value=[raw]),patch("main.get_noida_electric_buses",return_value=[]),patch("main.get_direct_bus_histories",return_value={}):
            bus=main.get_processed_buses()[0]
            self.assertEqual(bus["speed_history"][0]["speed"],42)
            self.assertEqual(bus["speed_history"][0]["time"],now)
            raw["timestamp"]="invalid"
            self.assertEqual(main.get_processed_buses()[0]["speed_history"],[])
