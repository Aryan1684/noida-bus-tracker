import unittest
from unittest.mock import MagicMock, patch
from services.collector_guard import CollectorGuard, COLLECTOR_LOCK

class CollectorGuardTests(unittest.TestCase):
    def setUp(self):
        self.connection = MagicMock()
        self.cursor = self.connection.cursor.return_value.__enter__.return_value
        self.guard = CollectorGuard(self.connection)

    def test_acquire_and_verify(self):
        self.cursor.fetchone.side_effect = [(123, True), (123, True)]
        self.guard.acquire()
        self.guard.check()
        self.assertEqual(self.guard.pid, 123)
        self.assertEqual(self.cursor.execute.call_args.args[1], (COLLECTOR_LOCK,))

    def test_existing_owner_fails_closed(self):
        self.cursor.fetchone.return_value = (123, False)
        with self.assertRaises(RuntimeError):
            self.guard.acquire()

    def test_lost_session_or_lock(self):
        self.cursor.fetchone.return_value = (123, True)
        self.guard.acquire()
        for row in ((124, True), (123, False)):
            self.cursor.fetchone.return_value = row
            with self.assertRaises(RuntimeError):
                self.guard.check()

    def test_heartbeat_failure_terminates(self):
        with patch.object(self.guard, "check", side_effect=RuntimeError), patch(
                "services.collector_guard.os._exit", side_effect=SystemExit(1)) as terminate:
            with self.assertRaises(SystemExit):
                self.guard._watch()
            terminate.assert_called_once_with(1)


class HandoffTests(unittest.TestCase):
    def setUp(self):
        from services.collector_guard import CollectorHandoff, LeaseBusy
        self.handoff = CollectorHandoff()
        self.busy = LeaseBusy()
        self.activate = MagicMock()

    @patch("services.collector_guard.start_collector_guard")
    def test_immediate(self, acquire):
        self.handoff.start("db", self.activate)
        self.activate.assert_called_once_with()

    @patch("services.collector_guard.start_collector_guard")
    def test_overlap(self, acquire):
        acquire.side_effect = [self.busy, self.busy, object()]
        with patch("services.collector_guard.threading.Thread") as thread:
            self.handoff.start("db", self.activate)
            self.activate.assert_not_called()
            thread.return_value.start.assert_called_once()
        with patch.object(self.handoff.stopping, "wait", return_value=False):
            self.handoff._wait("db", self.activate)
        self.activate.assert_called_once_with()
        self.assertEqual(acquire.call_count, 3)

    @patch("services.collector_guard.start_collector_guard")
    def test_shutdown_during_acquire(self, acquire):
        acquire.side_effect = lambda url: self.handoff.stop(MagicMock())
        with patch.object(self.handoff.stopping, "wait", return_value=False):
            self.handoff._wait("db", self.activate)
        self.activate.assert_not_called()

    @patch("services.collector_guard.start_collector_guard")
    def test_database_failure_still_fails_startup(self, acquire):
        acquire.side_effect = RuntimeError("database unavailable")
        with self.assertRaises(RuntimeError):
            self.handoff.start("db", self.activate)
        self.activate.assert_not_called()
