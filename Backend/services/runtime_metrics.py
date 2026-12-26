"""Bounded local latency windows. No raw URLs, identifiers, headers or bodies."""
from collections import defaultdict, deque
from contextlib import nullcontext
import json
import logging
import math
import os
import threading
import time

log = logging.getLogger("uvicorn.error")
_lock = threading.Lock()
_windows = defaultdict(lambda: deque(maxlen=2048))
_tracer = None


def start_tracing():
    global _tracer
    if _tracer or not os.getenv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"):
        return
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor
    from opentelemetry.sdk.trace.sampling import TraceIdRatioBased
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    from opentelemetry.sdk.resources import Resource

    provider = TracerProvider(resource=Resource.create({"service.name": "noida-bus-api"}),
                              sampler=TraceIdRatioBased(0.05))
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(timeout=3),
                                                   max_queue_size=256, max_export_batch_size=64))
    _tracer = provider.get_tracer("noida.http")


def latency():
    cutoff = time.monotonic() - 300
    with _lock:
        data = {route: [ms for stamp, ms in samples if stamp >= cutoff]
                for route, samples in _windows.items()}
    return {route: {"samples": len(values), "p95_ms": sorted(values)[math.ceil(.95*len(values))-1]}
            for route, values in data.items() if values}


class Observe:
    def __init__(self, app):
        self.app = app
        self.next_report = time.monotonic() + 60

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith("/api/"):
            return await self.app(scope, receive, send)
        path = scope["path"]
        route = path if path in {"/api/buses", "/api/buses/nearby", "/api/health",
                                  "/api/search-location", "/api/feedback/v2"} else "other"
        start = time.monotonic()
        status = 500
        size = 0

        async def measure(message):
            nonlocal status, size
            if message["type"] == "http.response.start":
                status = message["status"]
            elif message["type"] == "http.response.body":
                size += len(message.get("body", b""))
            await send(message)

        span = _tracer.start_as_current_span(route, record_exception=False,
                                              set_status_on_exception=False) if _tracer else nullcontext()
        with span as current:
            try:
                await self.app(scope, receive, measure)
            finally:
                now = time.monotonic()
                ms = round(1000*(now-start), 1)
                if current:
                    current.set_attribute("http.response.status_code", status)
                    current.set_attribute("http.response.body.size", size)
                with _lock:
                    _windows[route].append((now, ms))
                if status >= 500 or ms > 2000:
                    log.warning(json.dumps(dict(event="request", route=route, status=status, ms=ms, bytes=size)))
                if now >= self.next_report:
                    self.next_report = now + 60
                    report = latency()
                    log.info(json.dumps(dict(event="latency_5m", routes=report)))
                    for endpoint, sample in report.items():
                        if sample["samples"] >= 20 and sample["p95_ms"] > 2000:
                            log.warning(json.dumps(dict(event="slow_p95", route=endpoint, **sample)))
