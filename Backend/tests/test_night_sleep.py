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
