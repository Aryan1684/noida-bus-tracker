import sqlite3
import unittest
from services import gps_outage as gps


class OutageTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute("CREATE TABLE maintenance_settings(id INTEGER, gps_outage TEXT, gps_recovery TEXT)")
        self.db.execute("INSERT INTO maintenance_settings VALUES(1,NULL,NULL)")
        self.watch = gps.Monitor(lambda down: gps.persist(self.db.cursor(), False, down))
        self.ok = [{"gps_freshness": "fresh"}]

    def event(self):
        return self.db.execute("SELECT gps_outage FROM maintenance_settings").fetchone()[0]

    def test_incident(self):
        observe = self.watch.observe
        observe([])
        observe([{"gps_freshness": "stale"}])
        self.assertIsNone(self.event())
        observe([{"gps_freshness": "fresh", "vehicle_status": "no_signal"}])
        first = self.event()
        self.assertTrue(first)
        observe([])
        observe(self.ok)
        self.assertEqual(first, self.event())
        observe([])
        observe(self.ok)
        self.assertEqual(first, self.event())
        observe(self.ok)
        self.assertIsNone(self.event())
        for _ in range(3):
            observe([])
        self.assertNotEqual(first, self.event())

    def test_sleep_and_transient(self):
        for _ in range(4):
            self.watch.observe([])
            self.watch.observe([], sleeping=True)
        self.watch.observe([])
        self.watch.observe([])
        self.watch.observe(self.ok)
        self.assertIsNone(self.event())

    def test_priority(self):
        manual = dict(enabled=True, message="Manual", expires_at=123, gps_outage="x")
        self.assertEqual(gps.overlay(manual.copy()), manual)
        auto = gps.overlay(dict(enabled=False, gps_outage="x"))
        self.assertTrue(auto["enabled"])
        self.assertIsNone(auto["expires_at"])

    def test_push_claim(self):
        from unittest.mock import patch
        from tempfile import TemporaryDirectory
        from uuid import uuid4
        from fastapi import HTTPException
        from services import android_push as push

        msg = push.Message(id=uuid4(), title="Outage", body=gps.MESSAGE)
        with TemporaryDirectory() as tmp, patch.object(push.db, "DATABASE_URL", ""), \
                patch.object(push.db, "_connect", lambda: sqlite3.connect(tmp + "/history.db")), \
                patch.object(push, "setup_issue", return_value=""), \
                patch.object(push, "deliver", return_value=True) as deliver:
            push.submit(msg, outage=True)
            with self.assertRaises(HTTPException) as duplicate:
                push.submit(msg, outage=True)
            self.assertEqual(duplicate.exception.status_code, 409)
            deliver.assert_called_once()
            self.assertEqual(deliver.call_args.args[0]["android"]["ttl"], "120s")

    def test_recovery_only_once_after_reopening(self):
        def recovery():
            return self.db.execute("SELECT gps_recovery FROM maintenance_settings").fetchone()[0]

        self.watch.observe(self.ok)
        self.watch.observe(self.ok)
        self.assertIsNone(recovery())
        for _ in range(3):
            self.watch.observe([])
        down = self.event()
        self.watch.observe(self.ok)
        self.assertIsNone(recovery())
        self.watch.observe(self.ok)
        up = recovery()
        self.assertTrue(up)
        self.assertNotEqual(up, down)
        self.watch.observe(self.ok)
        self.assertEqual(recovery(), up)
        self.assertIsNone(gps.bulletin(dict(enabled=True, gps_recovery=up)))
        self.assertEqual(gps.bulletin(dict(enabled=False, gps_recovery=up))[0], up)
        for _ in range(3):
            self.watch.observe([])
        self.assertIsNone(recovery())

    def test_timestamp_over_snapshot(self):
        now = 1800000000
        rows = [dict(gps_fix_time=now-1300, snapshot_age_seconds=0),
                dict(gps_fix_time=now, vehicle_status="no_signal"),
                dict(gps_fix_time=now+3600)]
        self.assertEqual(gps.newest_fix(rows, now), now-1300)

    def test_stalled_worker_and_distinct_recovery_fixes(self):
        from unittest.mock import Mock, patch
        stop = Mock()
        stop.is_set.side_effect = [False] * 6 + [True]
        transitions = []
        fixes = [100, 100, 100, 990, 990, 999]
        with patch.object(gps, "worker_fix", side_effect=fixes), patch.object(gps.time, "time", return_value=1000):
            gps.watch_worker(None, None, stop, lambda: False, transitions.append)
        self.assertEqual(transitions, [True, False])
