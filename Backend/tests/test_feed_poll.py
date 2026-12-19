import os
import unittest
from email.utils import formatdate
from unittest.mock import Mock, patch

from services.feed_poll import FeedPoller, INTERVAL_SECONDS


class FeedTests(unittest.TestCase):
    def setUp(self):
        self.now = 1000
        self.feed = FeedPoller(60)
        self.post = Mock()
        self.response = self.post.return_value
        self.response.status_code = 200
        self.response.headers = {}
        self.response.json.return_value = []
        for mock in [patch.dict(os.environ, MARGDARSHI_POLLING_ENABLED="true"),
                     patch("services.feed_poll.time.monotonic", lambda: self.now),
                     patch("services.feed_poll.time.time", lambda: self.now)]:
            mock.start()
            self.addCleanup(mock.stop)

    def pull(self):
        return self.feed.fetch(self.post, "https://test.invalid/")

    def test_shared_limit_and_identity(self):
        self.assertGreaterEqual(INTERVAL_SECONDS, 60)
        self.assertEqual(self.pull(), [])
        self.now += 59
        with self.assertRaises(RuntimeError):
            self.pull()
        self.assertEqual(self.post.call_count, 1)
        kwargs = self.post.call_args.kwargs
        self.assertFalse(kwargs["allow_redirects"])
        self.assertEqual(set(kwargs["headers"]), {"User-Agent", "Accept"})
        self.assertIn("mailto:", kwargs["headers"]["User-Agent"])
        self.assertNotIn("Mozilla", kwargs["headers"]["User-Agent"])
        self.now += 1
        self.pull()
        self.assertEqual(self.post.call_count, 2)

    def test_forbidden_redirects_retry_after_and_errors(self):
        for status, header, seconds in [(403, "", 21600), (429, "900", 900),
                (429, "bad", 300), (503, formatdate(self.now+600, usegmt=True), 600),
                (500, "", 120), (302, "", 120)]:
            with self.subTest(status=status):
                self.post.reset_mock()
                self.feed = FeedPoller(60)
                self.response.status_code = status
                self.response.headers = {"Retry-After": header}
                with self.assertRaises(RuntimeError):
                    self.pull()
                self.assertEqual(self.feed.remaining(), seconds)
                with self.assertRaises(RuntimeError):
                    self.pull()
                self.post.assert_called_once()

    def test_network_failure_and_recovery(self):
        self.post.side_effect = TimeoutError()
        with self.assertRaises(TimeoutError):
            self.pull()
        self.now += 120
        self.post.side_effect = None
        self.response.json.return_value = {}
        with self.assertRaises(ValueError):
            self.pull()
        self.assertEqual(self.feed.remaining(), 240)
        self.now += 240
        self.response.json.return_value = []
        self.pull()
        self.assertEqual(self.feed.remaining(), 60)

    def test_no_parallel_fetch_or_disabled_poll(self):
        with self.feed.lock, self.assertRaises(RuntimeError):
            self.pull()
        with patch.dict(os.environ, MARGDARSHI_POLLING_ENABLED="false"), self.assertRaises(RuntimeError):
            self.pull()
        self.post.assert_not_called()
