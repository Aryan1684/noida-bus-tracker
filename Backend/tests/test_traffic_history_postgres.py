"""Run against the dedicated CI PostgreSQL container only."""
import os
import time
import unittest
from unittest.mock import patch
from services import traffic_history as history

DSN=os.getenv("TEST_MIGRATION_POSTGRES")

@unittest.skipUnless(DSN, "Dedicated CI PostgreSQL not configured")
class PostgresHistoryTests(unittest.TestCase):
    def test_persistent_checkpoints_and_restart_are_idempotent(self):
        import psycopg
        now=time.time()
        one=history.TrafficHistory()
        two=history.TrafficHistory()
        with patch.object(history,"CONFIG",{"analytics":DSN}), patch.object(history,"STARTED",now-10):
            with one.connection() as conn:
                one.schema(conn)
            with patch.object(history,"PROCESS","ci-history-one"), patch.object(history,"flatten",return_value=(4,1,0,0,0,0,0,0,0,0,3,1)):
                one.flush()
                one.acc.dirty.add(history.bucket(now))
                one.flush()
                self.assertIsNone(one.error)
            with patch.object(history,"PROCESS","ci-history-two"), patch.object(history,"flatten",return_value=(6,2,0,0,0,0,0,0,0,0,1,3)):
                two.flush()
                self.assertIsNone(two.error)
            try:
                with two.connection() as conn:
                    with conn.cursor() as c:
                        c.execute("SELECT SUM(fleet_a),SUM(fleet_r),SUM(hits),SUM(misses),COUNT(DISTINCT process_id) FROM public.traffic_history_hourly WHERE process_id IN ('ci-history-one','ci-history-two')")
                        self.assertEqual(tuple(c.fetchone()),(10,3,4,4,2))
                        c.execute("SELECT relrowsecurity FROM pg_class WHERE oid='public.traffic_history_hourly'::regclass")
                        self.assertTrue(c.fetchone()[0])
                result=two.read("24h")
                self.assertTrue(result["available"])
                self.assertGreaterEqual(result["lifetime"]["accepted"],10)
                self.assertGreaterEqual(result["process_starts"],2)
                self.assertEqual(len(result["series"]),24)
            finally:
                with two.connection() as conn:
                    with conn.cursor() as c:
                        c.execute("DELETE FROM public.traffic_history_hourly WHERE process_id IN ('ci-history-one','ci-history-two')")
