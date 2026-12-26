"""Optional cross-replica cache and duplicate submission protection."""
import hashlib
import json
import os
import re
import threading
import time

from fastapi import HTTPException
from starlette.responses import JSONResponse

_client = None
_retry_at = 0
_lock = threading.Lock()


def redis_client():
    global _client
    url = os.getenv("TRACKER_REDIS_URL")
    if not url or time.monotonic() < _retry_at:
        return None
    with _lock:
        if _client is None:
            from redis import Redis
            _client = Redis.from_url(url, decode_responses=True, socket_timeout=.3,
                                     socket_connect_timeout=.3, max_connections=8)
        return _client


def command(fn):
    global _retry_at
    try:
        client = redis_client()
        return fn(client) if client is not None else None
    except Exception:
        # Redis outages must not take down search or saturate worker threads.
        _retry_at = time.monotonic() + 30
        return None


def place_key(query):
    return "nbt:places:v1:" + hashlib.sha256(query.encode()).hexdigest()


def read_place(query):
    raw = command(lambda r: r.get(place_key(query)))
    if raw:
        try:
            data = json.loads(raw)
            if isinstance(data, dict) and isinstance(data.get("results"), list):
                return data
        except ValueError:
            pass
    return None


def store_place(query, result):
    command(lambda r: r.set(place_key(query), json.dumps(result), ex=600))


def submit_once(key, payload, deliver):
    if not key or not os.getenv("TRACKER_REDIS_URL"):
        return deliver()
    if not re.fullmatch(r"[A-Za-z0-9_-]{24,100}", key):
        raise HTTPException(400, "Invalid Idempotency-Key")
    name = "nbt:feedback:v1:" + hashlib.sha256(key.encode()).hexdigest()
    digest = hashlib.sha256(payload.model_dump_json(exclude={"time", "idempotency_key"}).encode()).hexdigest()
    pending = json.dumps({"digest": digest})
    # Keep a pending reservation on ambiguous delivery. Never store message or email.
    old = command(lambda r: r.set(name, pending, nx=True, ex=1800, get=True) or "reserved")
    if old is None:
        raise HTTPException(503, "Duplicate protection unavailable. Try again later.")
    if old != "reserved":
        record = json.loads(old)
        if record["digest"] != digest or "response" not in record:
            raise HTTPException(409, "Submission already pending or key reused.")
        return record["response"]
    result = deliver()
    command(lambda r: r.set(name, json.dumps({"digest": digest, "response": result}), xx=True, ex=1800))
    return result


class SubmissionLimit:
    """Global backstop, not IP-based. Local concurrency limits remain active."""
    def __init__(self, app):
        self.app = app
        self.lock = threading.Lock()
        self.count = 0
        self.until = 0

    async def __call__(self, scope, receive, send):
        if (scope["type"] == "http" and scope["method"] == "POST"
                and scope["path"] in ("/api/feedback", "/api/feedback/v2", "/api/report")):
            now = time.monotonic()
            with self.lock:
                if now >= self.until:
                    self.count, self.until = 0, now + 60
                self.count += 1
                limited = self.count > 60
            if limited:
                return await JSONResponse({"detail":"Too many submissions"}, status_code=429,
                                          headers={"Retry-After":"60"})(scope, receive, send)
        return await self.app(scope, receive, send)
