"""One in-flight GPS request, with a common deadline across all callers."""
import math
import os
import threading
import time
from email.utils import parsedate_to_datetime

INTERVAL_SECONDS = max(60, int(os.getenv("GPS_REFRESH_INTERVAL_SECONDS", "60")))
USER_AGENT = "NoidaBusTracker/1.0 (+https://noidabus.netlify.app/contact.html; mailto:raiaryan1684@gmail.com)"


def retry_seconds(value):
    if not value:
        return 0
    try:
        value = value.strip()
        if value.isascii() and value.isdecimal():
            return int(value)
        return max(0, math.ceil(parsedate_to_datetime(value).timestamp() - time.time()))
    except (TypeError, ValueError, OverflowError, OSError):
        return 0


class FeedPoller:
    def __init__(self, interval=INTERVAL_SECONDS):
        self.interval = interval
        self.lock = threading.Lock()
        self.failures = 0
        self.deadline = 0

    def remaining(self):
        return max(0, self.deadline - time.monotonic())

    def fetch(self, post, url):
        if os.getenv("MARGDARSHI_POLLING_ENABLED", "true").lower() not in {"1", "true", "yes"}:
            raise RuntimeError("GPS polling disabled")
        if not self.lock.acquire(blocking=False):
            raise RuntimeError("GPS request in progress")
        try:
            if self.remaining():
                raise RuntimeError("GPS poll deferred")
            self.deadline = time.monotonic() + self.interval
            status, requested_delay = None, 0
            try:
                response = post(url, timeout=(4, 8), allow_redirects=False,
                                headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
                status = response.status_code
                requested_delay = retry_seconds(response.headers.get("Retry-After"))
                if status != 200:
                    raise RuntimeError(f"GPS source HTTP {status}")
                data = response.json()
                if not isinstance(data, list):
                    raise ValueError("Unexpected GPS response")
            except Exception:
                self.failures = min(self.failures + 1, 10)
                delay = min(3600, self.interval * 2 ** self.failures)
                if status in (401, 403):
                    delay = 21600
                elif status == 429:
                    delay = max(delay, 300)
                self.deadline = max(self.deadline, time.monotonic() + max(requested_delay, delay))
                print(f"GPS source status={status or 'transport error'}; next poll in {math.ceil(self.remaining())}s", flush=True)
                raise
            self.failures = 0
            if requested_delay:
                self.deadline = max(self.deadline, time.monotonic() + requested_delay)
            return data
        finally:
            self.lock.release()


poller = FeedPoller()
