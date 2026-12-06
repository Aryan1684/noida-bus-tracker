import unittest
from unittest.mock import patch
from services.traffic_history import Accumulator, TrafficHistory, bucket, sums
from fastapi.testclient import TestClient
import main

class HistoryTests(unittest.TestCase):
    def test_hour_boundary_and_idempotent_pending(self):
        a=Accumulator()
        ts=1796550000
        start=bucket(ts)
        a.sample(start+1,(1,2,3,4,5,6,7,8,9,10,11,12))
        first=a.pending()
        self.assertEqual(first,a.pending())
        self.assertEqual(sums(first[0][1]),{"accepted":25,"rejected":30,"hits":11,"misses":12})
        a.committed([start])
        a.sample(start+60,(2,2,3,4,5,6,7,8,9,10,12,12))
        self.assertEqual(a.pending()[0][1][0],2)
        a.sample(start+3601,(3,2,3,4,5,6,7,8,9,10,13,12))
        self.assertEqual(a.pending()[1][1][0],1)
        self.assertEqual(a.pending()[1][1][10],1)
        a.committed([start,start+3600])
        self.assertFalse(a.pending())

    def test_ist_midnight(self):
        self.assertEqual(bucket(19800,86400),-19800)
        self.assertEqual(bucket(66600,86400),66600)

    def test_missing_database_is_not_fake_zeros(self):
        with patch("services.traffic_history.CONFIG",{"analytics":""}):
            result=TrafficHistory().read("24h")
        self.assertFalse(result["available"])
        self.assertNotIn("lifetime",result)

    def test_admin_access_and_window_validation(self):
        client=TestClient(main.app)
        with patch("main.verify_admin_token",return_value=False):
            self.assertEqual(client.get("/api/admin/traffic/history").status_code,401)
        with patch("main.verify_admin_token",return_value=True),patch("main.traffic_history.read",return_value={"available":True}) as read:
            self.assertEqual(client.get("/api/admin/traffic/history?window=7d").json(),{"available":True})
            read.assert_called_once_with("7d")
            self.assertEqual(client.get("/api/admin/traffic/history?window=999d").status_code,422)
