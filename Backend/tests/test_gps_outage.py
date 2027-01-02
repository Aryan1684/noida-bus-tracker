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
        from unittest.mock import patch
        clock = patch.object(gps.time, "time", return_value=1800000000)
        clock.start()
        self.addCleanup(clock.stop)
        self.seq = 0

    @property
    def ok(self):
        self.seq += 1
        return [{"bus_id": "A", "gps_fix_time": 1799999990 + self.seq}]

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
        rows = [dict(bus_id="A", gps_fix_time=now-1300, snapshot_age_seconds=0),
                dict(bus_id="A", gps_fix_time=now, vehicle_status="no_signal"),
                dict(bus_id="A", gps_fix_time=now+3600)]
        self.assertEqual(gps.fix_times(rows, now), {"A": now-1300})

    def test_stalled_worker_and_distinct_recovery_fixes(self):
        from unittest.mock import Mock, patch
        stop = Mock()
        stop.is_set.side_effect = [False] * 6 + [True]
        transitions = []
        fixes = [{"A": x} for x in [100, 100, 100, 100, 990, 999]]
        with patch.object(gps, "worker_fix", side_effect=fixes), patch.object(gps.time, "time", return_value=1000):
            gps.watch_worker(None, None, stop, lambda: False, transitions.append)
        self.assertEqual(transitions, [True, True, False])

    def test_watcher_recovery_with_alternating_duplicate_fixes(self):
        from unittest.mock import Mock, patch
        from datetime import datetime
        from zoneinfo import ZoneInfo

        for hour in (12, 3):
            with self.subTest(hour=hour):
                now = datetime(2027, 1, 2, hour, 0, tzinfo=ZoneInfo("Asia/Kolkata")).timestamp()
                stop = Mock()
                stop.is_set.side_effect = [False] * 6 + [True]
                transitions = []
                fixes = [{}, {}, {}, {"A": now + 90}, {"A": now + 90},
                         {"A": now + 150}]
                with patch.object(gps, "worker_fix", side_effect=fixes), \
                        patch.object(gps.time, "time", side_effect=[now + 30 * i for i in range(6)]):
                    gps.watch_worker(None, None, stop, lambda: False, transitions.append)
                self.assertEqual(transitions, [True, False] if hour == 12 else [False])

    def test_duplicate_grace_expires_without_progress(self):
        events = []
        monitor = gps.Monitor(events.append)
        now = 1800000000
        monitor.sample({"A": now}, False, now)
        for delay in (30, 60, 90):
            monitor.sample({"A": now}, False, now + delay)
            self.assertEqual(monitor.streak, 1)
            self.assertEqual(events, [])
        for delay in (120, 150, 180):
            monitor.sample({"A": now}, False, now + delay)
        self.assertEqual(events, [True])

    def test_missing_or_stale_fix_breaks_recovery_streak(self):
        now = 1800000000
        for first, interrupted in (
            ({"A": now}, {}),
            ({"A": now - 119}, {"A": now - 119}),
            ({"A": now}, {"B": now - 60}),
        ):
            with self.subTest(first=first, interrupted=interrupted):
                events = []
                monitor = gps.Monitor(events.append)
                # Seed a different bus so its unchanged fix cannot count as progress.
                monitor.previous["B"] = now - 60
                monitor.sample(first, False, now)
                self.assertEqual(monitor.streak, 1)
                monitor.sample(interrupted, False, now + 30)
                self.assertEqual(monitor.streak, -1)
                monitor.sample({"A": now + 60}, False, now + 60)
                self.assertEqual(events, [])
                monitor.sample({"A": now + 120}, False, now + 120)
                self.assertEqual(events, [False])

    def test_one_parked_bus_advancing_below_fleet_maximum(self):
        events = []
        monitor = gps.Monitor(events.append)
        now = 1800000000
        fleet = {str(i): now-500 for i in range(106)}
        fleet["0"] = now
        for n in range(6):
            fleet["1"] += 1
            monitor.sample(fleet, False, now+n)
        self.assertNotIn(True, events)
        for n in range(3):
            monitor.sample(fleet, False, now+10+n)
        self.assertTrue(events[-1])

    def test_ist_grace(self):
        from datetime import datetime
        from zoneinfo import ZoneInfo
        def instant(h, m):
            return datetime(2027, 1, 2, h, m, tzinfo=ZoneInfo("Asia/Kolkata")).timestamp()
        events = []
        monitor = gps.Monitor(events.append)
        for h, m in [(1,58), (1,59), (2,0), (3,0), (4,59), (5,0), (5,1)]:
            monitor.sample({}, False, instant(h,m))
        self.assertEqual(events, [])
        monitor.sample({}, False, instant(5,2))
        for m in [20,21]:
            monitor.sample({"1":instant(3,m)}, False, instant(3,m))
        self.assertEqual(events, [True, False])
