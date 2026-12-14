import unittest
from datetime import datetime, timedelta
from services.night_sleep import IST, effective

class NightSleepTests(unittest.TestCase):
    def at(self,h,m,day=10):
        return datetime(2026,12,day,h,m,tzinfo=IST)
    def test_boundaries(self):
        for h,m,active in [(0,29,False),(0,30,True),(2,0,True),(4,44,True),(4,45,False),(23,0,False)]:
            self.assertEqual(effective(now=self.at(h,m))["active"],active)
    def test_wake_only_current_night(self):
        t=self.at(2,0)
        cfg={"wake_until":effective(now=t)["end_at"]}
        self.assertFalse(effective(cfg,t)["active"])
        self.assertTrue(effective(cfg,t+timedelta(days=1))["active"])
    def test_disabled(self):
        self.assertFalse(effective({"enabled":False},self.at(2,0))["active"])
    def test_cross_midnight(self):
        cfg={"start":"23:00","end":"05:00"}
        self.assertTrue(effective(cfg,self.at(23,15))["active"])
        self.assertTrue(effective(cfg,self.at(0,15))["active"])
        self.assertFalse(effective(cfg,self.at(5,0))["active"])
    def test_rotation(self):
        t=self.at(2,0)
        self.assertNotEqual(effective(now=t)["message"],effective(now=t+timedelta(seconds=30))["message"])

class WebOnlySleepTests(unittest.TestCase):
    def test_public_status_split(self):
        from unittest.mock import patch
        from fastapi import Response
        import main
        raw={"enabled":False,"night_sleep_config":{"enabled":True}}
        effective_state={"enabled":True,"kind":"sleep","message":"Night nap","expires_at":123}
        with patch.object(main,"get_cached_maintenance_settings",return_value=raw) as get, patch.object(main,"read_maintenance_settings",return_value=effective_state):
            self.assertFalse(main.public_maintenance_status()["enabled"])
            get.assert_called_with(raw=True)
            self.assertEqual(main.public_web_status(Response())["kind"],"sleep")
    def test_shared_api_remains_available(self):
        import asyncio
        from types import SimpleNamespace
        from unittest.mock import patch
        import main
        request=SimpleNamespace(url=SimpleNamespace(path="/api/buses/nearby"),headers={"x-app-version":"2.1.1","x-app-platform":"android"},method="GET")
        async def downstream(_): return SimpleNamespace(headers={},status_code=200)
        with patch.object(main,"_unsupported_android_request",return_value=False), patch.object(main,"get_cached_maintenance_settings",return_value={"enabled":False}) as get:
            response=asyncio.run(main.enforce_maintenance_and_disable_caching(request,downstream))
            self.assertEqual(response.status_code,200)
            get.assert_called_with(raw=True)

    def test_fleet_gate_and_cors_only_during_sleep(self):
        from unittest.mock import patch
        from fastapi.testclient import TestClient
        import main
        def cached(raw=False):
            return {"enabled":False} if raw else {"enabled":True,"kind":"sleep","expires_at":123}
        with patch.object(main,"_unsupported_android_request",return_value=False), patch.object(main,"get_cached_maintenance_settings",side_effect=cached), patch.object(main,"get_processed_buses",return_value=[]):
            client=TestClient(main.app)
            response=client.get("/api/buses",headers={"Origin":"https://noidabus.netlify.app"})
            self.assertEqual(response.status_code,503)
            self.assertEqual(response.headers["access-control-allow-origin"],"https://noidabus.netlify.app")
            self.assertEqual(response.json()["kind"],"sleep")
            self.assertTrue(response.json()["maintenance"])
            self.assertFalse(client.get("/api/maintenance").json()["enabled"])
        with patch.object(main,"get_cached_maintenance_settings",return_value={"enabled":False}), patch.object(main,"get_processed_buses",return_value=[]), patch.object(main,"get_direct_snapshot_status",return_value={"state":"ok"}):
            self.assertEqual(main.get_buses()["buses"],[])



class NightBackendOptimizationTests(unittest.TestCase):
    def test_normal_and_night_intervals(self):
        from unittest.mock import patch
        from services import prediction_collector as c
        with patch.object(c,"_night_mode",return_value=True):
            state=c.optimization_status()
            self.assertEqual(state["gps_collection_seconds"],300)
            self.assertEqual(state["database_sync_seconds"],300)
            self.assertTrue(state["automatic_training_paused"])
        with patch.object(c,"_night_mode",return_value=False):
            state=c.optimization_status()
            self.assertEqual(state["gps_collection_seconds"],c.INTERVAL_SECONDS)
            self.assertEqual(state["database_sync_seconds"],c.GPS_DB_SYNC_SECONDS)
            self.assertFalse(state["automatic_training_paused"])

    def test_night_wait_interrupts_at_wake_instead_of_five_minutes(self):
        from unittest.mock import patch,Mock
        from services import prediction_collector as c
        event=Mock()
        event.is_set.return_value=False
        event.wait.return_value=False
        with patch.object(c,"_night_mode",side_effect=[True,False]),patch.object(c.time,"monotonic",side_effect=[0,0]):
            c._wait_for_cycle(event,300,True)
        event.wait.assert_called_once_with(1)

    def test_sleep_schedule_and_admin_wake_drive_backend(self):
        from unittest.mock import patch
        import main
        from services import prediction_collector as c
        for state,active in [({"enabled":True,"kind":"sleep"},True),({"enabled":False},False),({"enabled":True,"kind":"maintenance"},False)]:
            with patch.object(main,"get_cached_maintenance_settings",return_value=state),patch.object(c,"_night_mode",main._night_optimization_active):
                self.assertEqual(c.optimization_status()["active"],active)

    def test_automatic_training_does_not_touch_model_during_sleep(self):
        from unittest.mock import patch,Mock
        from services import prediction_collector as c
        event=Mock()
        event.is_set.side_effect=[False,True]
        with patch.object(c,"_training_stop_event",event),patch.object(c,"_night_mode",return_value=True),patch.object(c,"_wait_for_cycle") as wait,patch("services.forecast_training_service.train_forecast_model") as train,patch("services.forecast_training_service._load_model") as load:
            c._run_forecast_training()
        train.assert_not_called()
        load.assert_not_called()
        wait.assert_called_once_with(event,300,True)

    def test_manual_training_requires_wake(self):
        from unittest.mock import patch
        from fastapi import HTTPException
        import main
        with patch.object(main,"verify_admin_token",return_value=True),patch.object(main,"_night_optimization_active",return_value=True),patch.object(main,"train_forecast_model") as train:
            with self.assertRaises(HTTPException) as err:
                main.admin_train_forecast_model("test")
        self.assertEqual(err.exception.status_code,409)
        train.assert_not_called()

    def test_night_nearby_snapshot_retained_but_not_falsely_fresh(self):
        from unittest.mock import patch
        from services import gps_service as gps
        raw=[dict(bus_id="N1",gps_age_seconds=0,forecast_3m={"latitude":28.5},forecast_3m_available=True)]
        with patch.object(gps,"_snapshot_night_mode",return_value=True),patch.object(gps,"_direct_snapshot",raw),patch.object(gps,"_direct_snapshot_at",1000),patch.object(gps,"_direct_feed_checked_at",1000),patch.object(gps,"_direct_feed_state","available"),patch.object(gps.time,"time",return_value=1310):
            self.assertEqual(gps.get_direct_snapshot_status()["state"],"available")
            bus=gps.get_cached_direct_live_buses()[0]
            self.assertTrue(bus["data_stale"])
            self.assertFalse(bus["forecast_3m_available"])
            self.assertIsNone(bus["forecast_3m"])
