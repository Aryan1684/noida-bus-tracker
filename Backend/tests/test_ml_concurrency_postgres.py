"""Disposable PostgreSQL integration coverage for concurrent startup and writers."""
import os
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

DSN=os.getenv("TEST_MIGRATION_POSTGRES")

@unittest.skipUnless(DSN,"requires disposable CI PostgreSQL")
class MLConcurrencyPostgresTests(unittest.TestCase):
    def test_parallel_startup_and_bounded_audit_writes(self):
        import psycopg
        from psycopg.conninfo import make_conninfo
        from services import ml_prediction_service as ml
        from services import forecast_training_service as forecast
        from services import route_observations as route
        with psycopg.connect(DSN,autocommit=True) as db:
            db.execute("CREATE DATABASE ml_concurrency_test")
        dsn=make_conninfo(DSN,dbname="ml_concurrency_test")
        from services import settings_pool
        try:
            with settings_pool.checkout(dsn, None) as first:
                pid = first.info.backend_pid
            with settings_pool.checkout(dsn, None) as second:
                self.assertEqual(second.info.backend_pid, pid)
                self.assertEqual(second.execute("SELECT 1").fetchone(), (1,))
        finally:
            settings_pool.shutdown()
        now=time.time()
        gate=threading.Barrier(4)
        def audit():
            gate.wait(timeout=10)
            ml.record_validation_audit({"accepted":[{"bus_id":"A","timestamp":now} for _ in range(4)]})
            for _ in range(4):
                ml.record_validation_audit({"accepted":[{"bus_id":"A","timestamp":now} for _ in range(4)]})
        def ingest():
            gate.wait(timeout=10)
            for _ in range(8):
                ml.record_ingestion_log("test",1,1,0,0,0,0)
            ml.record_validation_audit({"accepted":[{"bus_id":"B","timestamp":now} for _ in range(4)]})
        def gps():
            gate.wait(timeout=10)
            ml.record_positions([{"bus_id":"B","time":now,"timestamp":str(now),"latitude":28.5,"longitude":77.4,"speed":20}],cleanup=True)
            self.assertEqual(len(ml.load_histories()["B"]),1)
        def model():
            gate.wait(timeout=10)
            self.assertIsNone(forecast._read_artifact())
            self.assertEqual(route.report()["observed_bus_count"],0)
        with patch.object(ml,"DATABASE_URL",dsn),patch.object(ml,"_initialized",False),patch.object(ml,"ensure_migrated"),patch.object(ml,"MAX_VALIDATION_LOG_ROWS",12),patch.object(ml,"MAX_INGESTION_LOG_ROWS",5),patch.object(forecast,"DATABASE_URL",dsn),patch.object(forecast,"_postgres_schema_ready",False),patch.object(route,"_schema_ready",False):
            with ThreadPoolExecutor(max_workers=4) as pool:
                tasks=[pool.submit(fn) for fn in (audit,ingest,gps,model)]
                for task in tasks:
                    task.result(timeout=45)
        # Finish each verification read before a separate connection rechecks schema grants.
        with psycopg.connect(dsn, autocommit=True) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM gps_validation_log").fetchone()[0],12)
            label = "Station O'Reilly"
            with patch.object(ml, "DATABASE_URL", dsn), patch.object(ml, "ensure_migrated"):
                ml.record_validation_audit({"rejected":[{"bus_id":"T", "reason":label,
                    "details":{"latitude":28.5,"longitude":77.4}}]})
            self.assertEqual(db.execute("SELECT reason, latitude FROM gps_validation_log WHERE bus_id=%s", ("T",)).fetchone(), (label, 28.5))
            self.assertEqual(db.execute("SELECT count(*) FROM ingestion_log").fetchone()[0],5)
            self.assertEqual(db.execute("SELECT count(*) FROM bus_positions").fetchone()[0],1)
            self.assertEqual(db.execute("SELECT count(*) FROM pg_class WHERE relname IN ('bus_positions','gps_validation_log','ingestion_log','forecast_model_artifacts','bus_route_observations') AND relrowsecurity").fetchone()[0],5)
            accepted = [{"bus_id": f"BUS{i}", "validation_trace": {
                "bus_id": f"BUS{i}", "stages": ["ordered" if i % 2 else "unchanged", "visible"]
            }} for i in range(10)]
            with patch.object(ml, "DATABASE_URL", dsn), patch.object(ml, "ensure_migrated"), \
                    patch.dict(os.environ, COMPACT_GPS_AUDIT="1"):
                ml.record_validation_audit({"accepted": accepted, "rejected": [
                    {"bus_id": "FAIL", "reason": label, "details": {"note": label}}]})
            rows = db.execute("SELECT bus_id, details FROM gps_validation_log ORDER BY id DESC LIMIT 11").fetchall()
            expected = [(item["bus_id"], str(item["validation_trace"])) for item in accepted]
            self.assertEqual(rows[::-1], expected + [("FAIL", str({"note": label}))])

    def test_exclusive_gps_takeover(self):
        import psycopg
        from services.collector_guard import CollectorGuard, LeaseBusy
        with psycopg.connect(DSN, autocommit=True) as standby:
            candidate = CollectorGuard(standby)
            with psycopg.connect(DSN, autocommit=True) as primary:
                owner = CollectorGuard(primary)
                owner.acquire()
                owner.check()
                with self.assertRaises(LeaseBusy):
                    candidate.acquire()
            candidate.acquire()
            candidate.check()
