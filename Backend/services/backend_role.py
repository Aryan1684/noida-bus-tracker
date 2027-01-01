"""Opt-in split between public API and GPS/ML processing.
Default monolith behavior remains unchanged. No automatic failover or quota rotation.
"""
import asyncio
from contextlib import contextmanager
from queue import Empty, Full, LifoQueue
import os
import secrets
import threading
import time
from urllib.parse import urlsplit

import requests
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from services import fleet_redis
from services.public_stops import upgrade_worker_payload
from services.analytics_service import verify_admin_token

TOKEN_HEADER = "x-tracker-worker-token"
WORKER_ROUTES = {
    ("GET", "/api/buses"),
    ("GET", "/api/buses/nearby"),
    ("GET", "/api/health"),
    ("GET", "/api/admin/health"),
    ("GET", "/api/admin/fleet"),
    ("GET", "/api/admin/forecast-model"),
    ("GET", "/api/admin/forecast-model/progress"),
    ("POST", "/api/admin/forecast-model/train"),
    ("GET", "/api/admin/ingestion"),
    ("GET", "/api/admin/processing-status"),
    ("GET", "/api/admin/route-observations"),
    ("GET", "/api/admin/database-migration"),
}
# Admin dashboards can be moved only after measuring the worker's peak RAM.
REPORT_ROUTES = {
    ("GET", "/api/admin/analytics"),
    ("GET", "/api/admin/mobile-analytics"),
}
HEAVY_ROUTES = REPORT_ROUTES | {
    ("GET", "/api/admin/route-observations"),
    ("POST", "/api/admin/forecast-model/train"),
}
MAX_RESPONSE_BYTES = 8 * 1024 * 1024
MAX_PUBLIC_RESPONSE_BYTES = 4 * 1024 * 1024
_FLEET_WORKERS = 6
_FLEET_WAIT_SECONDS = 2.0
_FORWARD_LIMIT = threading.BoundedSemaphore(_FLEET_WORKERS)
_HEALTH_LIMIT = threading.BoundedSemaphore(2)
_ADMIN_FORWARD_LIMIT = threading.BoundedSemaphore(4)
_ADMIN_HEAVY_FORWARD_LIMIT = threading.BoundedSemaphore(1)
_WORKER_HEAVY_LIMIT = threading.BoundedSemaphore(1)


def offload_reports(env=None):
    env = os.environ if env is None else env
    return (env.get("OFFLOAD_ADMIN_REPORTS") or "").lower().strip() in {"1", "true", "yes"}


def busy():
    return JSONResponse({"detail": {"code": "processing_busy",
        "message": "Processing is busy. Please retry shortly."}}, status_code=429,
        headers={"Retry-After": "5", "Cache-Control": "no-store"})


def process_rss_bytes():
    try:
        with open("/proc/self/status", encoding="ascii") as status:
            for line in status:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) * 1024
    except (OSError, ValueError, IndexError):
        pass
    return None


def read_config(env=None):
    env = os.environ if env is None else env
    role = (env.get("BACKEND_ROLE") or "monolith").strip().lower()
    if role not in {"monolith", "api", "processing"}:
        raise ValueError("Unknown BACKEND_ROLE")
    if role == "monolith":
        return role, "", ""
    token = (env.get("TRACKER_WORKER_TOKEN") or "").strip()
    if len(token) < 32 or not token.isascii() or any(c.isspace() for c in token):
        raise ValueError("Split backend requires a strong ASCII TRACKER_WORKER_TOKEN")
    origin = (env.get("TRACKER_WORKER_URL") or "").strip().rstrip("/")
    if role == "api":
        parsed = urlsplit(origin)
        if (parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
                or parsed.password is not None or parsed.path or parsed.query or parsed.fragment):
            raise ValueError("TRACKER_WORKER_URL must be an HTTPS origin")
    return role, origin, token


def _unavailable():
    response = JSONResponse({"detail": {"code": "processing_unavailable",
        "message": "Live bus processing is temporarily unavailable. Please retry shortly."}},
        status_code=503, headers={"Retry-After": "10", "Cache-Control": "no-store"})
    response.processing_failure = True
    return response


def _passive_response():
    return JSONResponse({"detail": {"code": "collector_standby"}}, status_code=503,
                        headers={"Cache-Control": "no-store", "Retry-After": "10",
                                 "X-Tracker-Passive": "1"})


_fleet_sessions = LifoQueue(maxsize=_FLEET_WORKERS)


@contextmanager
def _transport(method, path):
    # Reuse TLS connections only for public reads. Each request leases an
    # exclusive session, never sharing caller headers or upstream cookies.
    if method != "GET" or path not in ("/api/buses", "/api/buses/nearby"):
        yield requests.request
        return
    try:
        session = _fleet_sessions.get_nowait()
        _fleet_sessions.task_done()
    except Empty:
        session = requests.Session()
    try:
        yield session.request
    finally:
        session.cookies.clear()
        try:
            _fleet_sessions.put_nowait(session)
        except Full:
            session.close()


def _forward(method, path, query, headers, origin, token):
    admin = path.startswith("/api/admin/")
    # Dashboard status cards load concurrently; keep expensive reports/training
    # isolated so they cannot starve small health and ingestion requests.
    gate = (_ADMIN_HEAVY_FORWARD_LIMIT if (method, path) in HEAVY_ROUTES
            else _ADMIN_FORWARD_LIMIT if admin
            else _HEALTH_LIMIT if path == "/api/health" else _FORWARD_LIMIT)
    limit = MAX_RESPONSE_BYTES if admin else MAX_PUBLIC_RESPONSE_BYTES
    if not gate.acquire(blocking=False):
        return busy()
    try:
        outbound = {"Accept": "application/json", TOKEN_HEADER: token}
        for key in ("user-agent", "x-app-version", "x-app-platform", "origin"):
            if key in headers:
                outbound[key] = headers[key]
        if path.startswith("/api/admin/") and "x-admin-token" in headers:
            outbound["x-admin-token"] = headers["x-admin-token"]
        # Never retry a manual training POST or follow redirects carrying secrets.
        timeout = (4, 90 if method == "POST" else 12)
        with _transport(method, path) as request, request(
                method, origin + path, params=query, headers=outbound,
                timeout=timeout, allow_redirects=False, stream=True) as upstream:
            if not 200 <= upstream.status_code <= 599 or 300 <= upstream.status_code < 400:
                return _unavailable()
            chunks = bytearray()
            for chunk in upstream.iter_content(chunk_size=65536):
                if len(chunks) + len(chunk) > limit:
                    return _unavailable()
                chunks.extend(chunk)
            result_headers = {"Cache-Control": "no-store"}
            for key in ("content-type", "retry-after", "x-tracker-poll-after"):
                if key in upstream.headers:
                    result_headers[key] = upstream.headers[key]
            body = bytes(chunks)
            if (upstream.status_code == 200 and path in ("/api/buses", "/api/buses/nearby")
                    and upstream.headers.get("x-tracker-stop-format") != "6"):
                version = upstream.headers.get("x-tracker-stop-format")
                upgraded = upgrade_worker_payload(body, time.time(), names_only=version == "4", depot_only=version == "5")
                if len(upgraded) <= limit:
                    body = upgraded
            response = Response(body, status_code=upstream.status_code, headers=result_headers)
            if upstream.status_code == 503 and upstream.headers.get("x-tracker-passive") == "1":
                response.processing_failure = True
            return response
    except requests.RequestException:
        return _unavailable()
    finally:
        gate.release()


class BackendRoleMiddleware:
    def __init__(self, app, config, cache_allowed=None, election=None):
        self.app = app
        self.role, self.origin, self.token = config
        self.election = election
        self.backup = None
        self.prefer_backup = False
        if self.role == "api" and os.getenv("TRACKER_BACKUP_WORKER_URL"):
            _, other, _ = read_config({"BACKEND_ROLE": "api",
                "TRACKER_WORKER_URL": os.environ["TRACKER_BACKUP_WORKER_URL"],
                "TRACKER_WORKER_TOKEN": self.token})
            if other == self.origin:
                raise ValueError("Backup must be a different processing service")
            self.backup = other
        self.offload_reports = offload_reports()
        # ASGI event-loop state only. Never short-circuit health, writes or scheduled sleep.
        self.pending = None
        self.fleet_slots = asyncio.BoundedSemaphore(_FLEET_WORKERS)
        self.cache_allowed = cache_allowed
        self.standby = os.getenv("STANDBY_READ_TOKEN", "") if self.role == "processing" else ""
        if self.standby and (len(self.standby) < 32 or self.standby == self.token
                             or not self.standby.isascii() or not self.standby.isalnum()):
            raise ValueError("Use a distinct random hexadecimal standby credential of at least 32 characters")
        self.cache = (fleet_redis.FleetCache(self.origin, self.token, MAX_PUBLIC_RESPONSE_BYTES)
                      if self.role == "api" and cache_allowed and fleet_redis.enabled() else None)
        self.combine = os.getenv("COMBINE_WEB_FLEET", "1") != "0"
        self.failures = 0
        self.retry_after = 0.0

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or self.role == "monolith":
            return await self.app(scope, receive, send)
        request = Request(scope)
        path, method = request.url.path, request.method
        route = (method, path)
        selected = route in WORKER_ROUTES or (route in REPORT_ROUTES and (self.role == "processing" or self.offload_reports))
        # The API reads the shared observations table directly. Keep the worker
        # endpoint available to older API deployments during a rolling update.
        if self.role == "api" and route == ("GET", "/api/admin/route-observations"):
            if TOKEN_HEADER in request.headers:
                return await _unavailable()(scope, receive, send)
            if not await run_in_threadpool(verify_admin_token, request.headers.get("x-admin-token")):
                return await JSONResponse({"detail": "Invalid admin token"}, status_code=401)(scope, receive, send)
            selected = False
        if self.role == "processing":
            # Only a cheap liveness check is public; fleet and admin routes need
            # the server-to-server credential in addition to normal admin auth.
            if method == "GET" and path == "/api/livez":
                return await self.app(scope, receive, send)
            provided = request.headers.get(TOKEN_HEADER, "")
            waiting = self.election and not self.election.ready.is_set()
            if (self.standby and method == "GET" and path in ("/api/buses", "/api/buses/nearby")
                    and secrets.compare_digest(provided.encode(), self.standby.encode())):
                if waiting:
                    return await _passive_response()(scope, receive, send)
                # The standby is web-only. Never bypass the website sleep schedule.
                if not self.cache_allowed or not self.cache_allowed():
                    return await JSONResponse({"maintenance": True, "kind": "sleep"}, 503,
                                              headers={"Cache-Control": "no-store"})(scope, receive, send)
                return await self.app(scope, receive, send)
            if not selected or not secrets.compare_digest(provided.encode(), self.token.encode()):
                response = JSONResponse({"detail": "Not found"}, status_code=404)
                return await response(scope, receive, send)
            if waiting:
                return await _passive_response()(scope, receive, send)
            if route in HEAVY_ROUTES:
                if not _WORKER_HEAVY_LIMIT.acquire(blocking=False):
                    return await busy()(scope, receive, send)
                try:
                    return await self.app(scope, receive, send)
                finally:
                    _WORKER_HEAVY_LIMIT.release()
        elif selected:
            if path.startswith("/api/admin/") and not await run_in_threadpool(verify_admin_token, request.headers.get("x-admin-token")):
                return await JSONResponse({"detail": "Invalid admin token"}, status_code=401)(scope, receive, send)
            # Fail closed on an accidental self-proxy loop.
            if TOKEN_HEADER in request.headers:
                return await _unavailable()(scope, receive, send)
            fleet = method == "GET" and path in ("/api/buses", "/api/buses/nearby")
            if fleet and self.retry_after > time.monotonic():
                return await _unavailable()(scope, receive, send)
            headers = dict(request.headers)
            query = list(request.query_params.multi_items())
            # Only the public website snapshot is identical across callers.
            # Browser cache busters do not affect the worker's response.
            share = (self.combine and route == ("GET", "/api/buses")
                     and all(key == "_refresh" for key, _ in query)
                     and not any(key in headers for key in (
                         "x-app-version", "x-app-platform", "x-admin-token", "authorization", "cookie"))
                     and not headers.get("user-agent", "").lower().startswith("dart/"))
            if share and self.cache and not self.cache_allowed():
                share = False
            if share:
                task = self.pending
                if task is None or task.done():
                    task = asyncio.create_task(self._public_snapshot(headers))
                    self.pending = task
                    task.add_done_callback(self._release)
                # A disconnected tab must not cancel other riders' requests.
                response = await asyncio.shield(task)
            else:
                response = await self._fetch(method, path, query, headers, fleet)
            return await response(scope, receive, send)
        return await self.app(scope, receive, send)

    async def _public_snapshot(self, headers):
        if self.cache:
            cached = await run_in_threadpool(self.cache.read)
            if cached is not None and self.cache_allowed():
                return Response(cached.body, headers={**cached.headers, "X-Tracker-Fleet-Cache": "hit"})
        started = time.time()
        response = await self._fetch("GET", "/api/buses", [], headers, True)
        if self.cache and self.cache_allowed():
            stored = await run_in_threadpool(self.cache.store, response, started)
            if stored:
                return Response(response.body, headers={**response.headers, "X-Tracker-Fleet-Cache": stored})
        return response

    def _release(self, task):
        if self.pending is task:
            self.pending = None
        if not task.cancelled():
            task.exception()  # Observe errors even if all callers disconnected.

    async def _read_worker(self, method, path, query, headers, origin, token):
        # Only public idempotent reads. No replay of maintenance, throttled reads,
        # authenticated reports or training. Prefer the last reachable leader.
        use_backup = self.prefer_backup
        first, second = (self.backup, origin) if use_backup else (origin, self.backup)
        result = await run_in_threadpool(_forward, method, path, query, headers, first, token)
        if second and (getattr(result, "processing_failure", False) or result.status_code in (502, 504)):
            result = await run_in_threadpool(_forward, method, path, query, headers, second, token)
            if result.status_code == 200:
                self.prefer_backup = not use_backup
        return result

    async def _fetch(self, method, path, query, headers, fleet):
        # Count failures once per worker call, regardless of waiting clients.
        args = (method, path, query, headers, self.origin, self.token)
        if not fleet:
            if method == "GET" and path == "/api/health":
                return await self._read_worker(*args)
            return await run_in_threadpool(_forward, *args)

        # Keep queued Nearby reads off the thread pool. The outer traffic gate
        # bounds waiting requests. Recheck the circuit after waiting.
        try:
            async with asyncio.timeout(_FLEET_WAIT_SECONDS):
                await self.fleet_slots.acquire()
        except TimeoutError:
            return busy()
        try:
            if self.retry_after > time.monotonic():
                return _unavailable()
            response = await self._read_worker(*args)
            if getattr(response, "processing_failure", False):
                self.failures += 1
                if self.failures >= 3:
                    self.retry_after = time.monotonic() + 10
            elif response.status_code == 200:
                self.failures = 0
                self.retry_after = 0.0
            return response
        finally:
            self.fleet_slots.release()
