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

    def test_batch_predicts_once_for_multiple_buses_and_rejects_invalid_origin(self):
        now = time.time()
        histories = {}
        buses = []
        for bus_id in ("ONE", "TWO", "STALE"):
            points = [dict(time=now-150+i*30, latitude=28.5, longitude=77.4+i*.0001, speed=20) for i in range(6)]
            histories[bus_id] = points
            buses.append(dict(points[-1], bus_id=bus_id, gps_fix_time=now, speed_valid=True, is_stale=bus_id=="STALE"))
        model = Mock()
        model.predict.side_effect = lambda rows: [(10,20)] * len(rows)
        with patch.object(f, "_model_cache", {"model":model,"feature_version":2}):
            batch = f.forecasts_for_fixes(buses, histories, now=now)
            self.assertEqual(set(batch), {"ONE","TWO"})
            model.predict.assert_called_once()
            self.assertEqual(len(model.predict.call_args.args[0]), 2)
            for bus in buses[:2]:
                self.assertTrue(f.forecast_matches_fix(batch[bus["bus_id"]], bus, now))
                self.assertEqual(batch[bus["bus_id"]], f.forecast_for_fix(bus, histories[bus["bus_id"]], now=now))

    def test_pending_route_retains_previous_estimate_without_replacing_current_fix(self):
        now = time.time()
        raw = dict(bus_id="SYNC", depot_name="NOIDA ELECTRIC", latitude=28.5, longitude=77.4,
                   speed=20, speed_valid=True, timestamp=now, gps_fix_time=now)
        old = dict(raw, timestamp=now-30, gps_fix_time=now-30, longitude=77.399,
                   enrichment_status="complete", likely_next_stop="Botanical Garden")
        with patch("main.get_direct_snapshot_status",return_value={"state":"available"}),patch("main.get_cached_direct_live_buses",return_value=[raw]),patch("main.get_noida_electric_buses",return_value=[old]):
            bus = main._assemble_processed_buses()[0]
        self.assertEqual(bus["enrichment_status"], "pending")
        self.assertEqual(bus["longitude"], raw["longitude"])
        self.assertEqual(bus["previous_route_estimate"]["next_stop"], "Botanical Garden")
        self.assertNotIn("likely_next_stop", bus)
        self.assertTrue(bus["nearby_place"])
        self.assertFalse(bus["forecast_3m_available"])

    def test_previous_forecast_is_not_marked_live_and_expires(self):
        now = time.time()
        raw = dict(bus_id="SYNC", depot_name="NOIDA ELECTRIC", latitude=28.5, longitude=77.4,
                   speed=20, speed_valid=True, timestamp=now, gps_fix_time=now)
        for age, expected in ((30, True), (121, False)):
            bus = dict(raw, previous_forecast_3m={"origin_fix_time":now-age,"latitude":28.51,"longitude":77.41})
            with patch("main.get_direct_snapshot_status",return_value={"state":"available"}),patch("main.get_cached_direct_live_buses",return_value=[bus]),patch("main.get_noida_electric_buses",return_value=[]):
                result = main._assemble_processed_buses()[0]
            self.assertEqual("previous_forecast_3m" in result, expected)
            self.assertIsNone(result["forecast_3m"])
            self.assertFalse(result["forecast_3m_available"])

    def test_nearby_place_present_for_matching_pending_and_stale_fixes(self):
        now = time.time()
        raw = dict(bus_id="PLACE", depot_name="NOIDA ELECTRIC", latitude=28.60226, longitude=77.44936,
                   speed=18.7, speed_valid=True, timestamp=now, gps_fix_time=now)
        for stale, matches in ((False, True), (False, False), (True, False)):
            current = dict(raw, is_stale=stale, data_stale=stale, snapshot_stale=stale)
            old = dict(raw, enrichment_status="complete", nearby_place="Nearby location being resolved",
                       timestamp=now if matches else now-30)
            with patch("main.get_direct_snapshot_status",return_value={"state":"available"}),patch("main.get_cached_direct_live_buses",return_value=[current]),patch("main.get_noida_electric_buses",return_value=[old]):
                bus = main._assemble_processed_buses()[0]
            self.assertTrue(bus["nearby_place"])
            self.assertNotIn("being resolved", bus["nearby_place"])
            self.assertIn(bus["nearby_place_source"], ("route_landmark","area_fallback"))
            self.assertEqual(bus["gps_fix_time"], now)
