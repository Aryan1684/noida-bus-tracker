"""Opt-in split between public API and GPS/ML processing.
Default monolith behavior remains unchanged. No automatic failover or quota rotation.
"""
import os
import secrets
import threading
from urllib.parse import urlsplit

import requests
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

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
}
MAX_RESPONSE_BYTES = 8 * 1024 * 1024
_FORWARD_LIMIT = threading.BoundedSemaphore(16)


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
    return JSONResponse({"detail": {"code": "processing_unavailable",
        "message": "Live bus processing is temporarily unavailable. Please retry shortly."}},
        status_code=503, headers={"Retry-After": "10", "Cache-Control": "no-store"})


def _forward(method, path, query, headers, origin, token):
    if not _FORWARD_LIMIT.acquire(blocking=False):
        return _unavailable()
    try:
        outbound = {"Accept": "application/json", TOKEN_HEADER: token}
        for key in ("user-agent", "x-app-version", "x-app-platform", "origin"):
            if key in headers:
                outbound[key] = headers[key]
        if path.startswith("/api/admin/") and "x-admin-token" in headers:
            outbound["x-admin-token"] = headers["x-admin-token"]
        # Never retry a manual training POST or follow redirects carrying secrets.
        timeout = (4, 90 if method == "POST" else 12)
        with requests.request(method, origin + path, params=query, headers=outbound,
                              timeout=timeout, allow_redirects=False, stream=True) as upstream:
            if not 200 <= upstream.status_code <= 599 or 300 <= upstream.status_code < 400:
                return _unavailable()
            chunks = bytearray()
            for chunk in upstream.iter_content(chunk_size=65536):
                chunks.extend(chunk)
                if len(chunks) > MAX_RESPONSE_BYTES:
                    return _unavailable()
            result_headers = {"Cache-Control": "no-store"}
            for key in ("content-type", "retry-after", "x-tracker-poll-after"):
                if key in upstream.headers:
                    result_headers[key] = upstream.headers[key]
            return Response(bytes(chunks), status_code=upstream.status_code, headers=result_headers)
    except requests.RequestException:
        return _unavailable()
    finally:
        _FORWARD_LIMIT.release()


class BackendRoleMiddleware:
    def __init__(self, app, config):
        self.app = app
        self.role, self.origin, self.token = config

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or self.role == "monolith":
            return await self.app(scope, receive, send)
        request = Request(scope)
        path, method = request.url.path, request.method
        selected = (method, path) in WORKER_ROUTES
        if self.role == "processing":
            # Only a cheap liveness check is public; fleet and admin routes need
            # the server-to-server credential in addition to normal admin auth.
            if method == "GET" and path == "/api/livez":
                return await self.app(scope, receive, send)
            provided = request.headers.get(TOKEN_HEADER, "")
            if not selected or not secrets.compare_digest(provided.encode(), self.token.encode()):
                response = JSONResponse({"detail": "Not found"}, status_code=404)
                return await response(scope, receive, send)
        elif selected:
            # Fail closed on an accidental self-proxy loop.
            if TOKEN_HEADER in request.headers:
                return await _unavailable()(scope, receive, send)
            response = await run_in_threadpool(_forward, method, path, list(request.query_params.multi_items()),
                                              dict(request.headers), self.origin, self.token)
            return await response(scope, receive, send)
        return await self.app(scope, receive, send)
