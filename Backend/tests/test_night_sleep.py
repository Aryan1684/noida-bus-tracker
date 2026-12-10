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

    def test_fleet_gate_only_during_sleep(self):
        import asyncio
        import json
        from types import SimpleNamespace
        from unittest.mock import patch
        import main
        async def downstream(_):
            return SimpleNamespace(headers={},status_code=200)
        for path in ("/api/buses","/api/buses/nearby","/api/maintenance","/api/feedback"):
            request=SimpleNamespace(url=SimpleNamespace(path=path),headers={},method="GET")
            def cached(raw=False):
                return {"enabled":False} if raw else {"enabled":True,"kind":"sleep","expires_at":123}
            with patch.object(main,"_unsupported_android_request",return_value=False), patch.object(main,"get_cached_maintenance_settings",side_effect=cached):
                response=asyncio.run(main.enforce_maintenance_and_disable_caching(request,downstream))
                self.assertEqual(response.status_code,503 if path=="/api/buses" else 200)
                if path=="/api/buses":
                    self.assertEqual(json.loads(response.body)["kind"],"sleep")
                    self.assertTrue(json.loads(response.body)["maintenance"])
        request=SimpleNamespace(url=SimpleNamespace(path="/api/buses"),headers={},method="GET")
        with patch.object(main,"_unsupported_android_request",return_value=False), patch.object(main,"get_cached_maintenance_settings",return_value={"enabled":False}):
            self.assertEqual(asyncio.run(main.enforce_maintenance_and_disable_caching(request,downstream)).status_code,200)
