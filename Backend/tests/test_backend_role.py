import unittest
from unittest.mock import patch, MagicMock

from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.responses import JSONResponse

from services.backend_role import BackendRoleMiddleware, read_config, _forward

TOKEN = "a" * 48
ORIGIN = "https://worker.example.com"


def make_app(role):
    app = FastAPI()
    @app.get("/api/buses")
    def buses():
        return {"count": 1}
    @app.get("/api/livez")
    def livez():
        return {"status": "ok"}
    @app.get("/api/analytics")
    def analytics():
        return {"local": True}
    @app.get("/api/admin/analytics")
    def report():
        return {"local_report": True}
    @app.get("/api/admin/route-observations")
    def history():
        return {"local_history": True}
    @app.post("/api/admin/forecast-model/train")
    def train():
        return {"trained": True}
    app.add_middleware(BackendRoleMiddleware, config=(role, ORIGIN, TOKEN))
    return TestClient(app)


class RoleTests(unittest.TestCase):
    def test_history_reads_shared_table_without_worker_proxy(self):
        with patch("services.backend_role._forward") as forward, patch(
                "services.backend_role.verify_admin_token", side_effect=lambda t: t == "test"):
            client = make_app("api")
            self.assertEqual(client.get("/api/admin/route-observations").status_code, 401)
            response = client.get("/api/admin/route-observations", headers={"X-Admin-Token": "test"})
            self.assertEqual(response.json(), {"local_history": True})
            forward.assert_not_called()
        self.assertEqual(make_app("processing").get("/api/admin/route-observations").status_code, 404)

    def test_default_monolith(self):
        self.assertEqual(read_config({}), ("monolith", "", ""))
        self.assertEqual(make_app("monolith").get("/api/buses").json(), {"count": 1})

    def test_invalid_split_configuration(self):
        for env in ({"BACKEND_ROLE": "unknown"}, {"BACKEND_ROLE": "processing"},
                    {"BACKEND_ROLE": "api", "TRACKER_WORKER_TOKEN": TOKEN,
                     "TRACKER_WORKER_URL": "http://worker.example.com"}):
            with self.assertRaises(ValueError):
                read_config(env)

    def test_worker_requires_token_and_blocks_non_worker_routes(self):
        client = make_app("processing")
        self.assertEqual(client.get("/api/livez").status_code, 200)
        self.assertEqual(client.get("/api/buses").status_code, 404)
        self.assertEqual(client.get("/api/buses", headers={"x-tracker-worker-token": TOKEN}).status_code, 200)
        self.assertEqual(client.get("/api/analytics", headers={"x-tracker-worker-token": TOKEN}).status_code, 404)

    def test_api_forwards_only_selected_routes(self):
        client = make_app("api")
        with patch("services.backend_role._forward", return_value=JSONResponse({"remote": True})) as forward:
            self.assertEqual(client.get("/api/buses?a=1&a=2").json(), {"remote": True})
            self.assertEqual(forward.call_args.args[2], [("a", "1"), ("a", "2")])
            self.assertEqual(client.get("/api/analytics").json(), {"local": True})
            self.assertEqual(client.get("/api/buses", headers={"x-tracker-worker-token": TOKEN}).status_code, 503)
            self.assertEqual(forward.call_count, 1)

    def test_transport_whitelist_no_redirect_no_retry(self):
        with patch("services.backend_role.requests.request") as request:
            upstream = request.return_value.__enter__.return_value
            upstream.status_code = 200
            upstream.headers = {"content-type": "application/json"}
            upstream.iter_content.return_value = [b'{"ok":true}']
            response = _forward("POST", "/api/admin/forecast-model/train", [],
                                {"x-admin-token": "admin", "cookie": "secret"}, ORIGIN, TOKEN)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(request.call_count, 1)
            self.assertFalse(request.call_args.kwargs["allow_redirects"])
            self.assertNotIn("cookie", request.call_args.kwargs["headers"])
            self.assertEqual(request.call_args.kwargs["headers"]["x-admin-token"], "admin")
        with patch("services.backend_role.requests.Session.request") as fleet_request:
            fleet_request.return_value.__enter__.return_value.status_code = 302
            self.assertEqual(_forward("GET", "/api/buses", [], {}, ORIGIN, TOKEN).status_code, 503)
            self.assertFalse(fleet_request.call_args.kwargs["allow_redirects"])

    def test_admin_report_offload_is_opt_in_and_authenticated(self):
        with patch.dict("os.environ", {"OFFLOAD_ADMIN_REPORTS": "0", "ADMIN_TOKEN": "admin"}):
            with patch("services.backend_role._forward") as forward:
                self.assertEqual(make_app("api").get("/api/admin/analytics").json(), {"local_report": True})
                forward.assert_not_called()
        with patch.dict("os.environ", {"OFFLOAD_ADMIN_REPORTS": "1", "ADMIN_TOKEN": "admin"}):
            client = make_app("api")
            with patch("services.backend_role._forward", return_value=JSONResponse({"remote": True})) as forward:
                self.assertEqual(client.get("/api/admin/analytics").status_code, 401)
                forward.assert_not_called()
                self.assertEqual(client.get("/api/admin/analytics", headers={"x-admin-token": "admin"}).json(), {"remote": True})
                forward.assert_called_once()

    def test_fleet_connection_reuse_is_exclusive_and_cookie_free(self):
        from queue import LifoQueue
        from services.backend_role import _transport
        import requests
        with patch("services.backend_role._fleet_sessions", LifoQueue(2)):
            with _transport("GET", "/api/buses") as first:
                first.__self__.cookies.set("test", "one")
                with _transport("GET", "/api/buses") as concurrent:
                    self.assertIsNot(first.__self__, concurrent.__self__)
            with _transport("GET", "/api/buses/nearby") as second:
                self.assertIs(first.__self__, second.__self__)
                self.assertFalse(second.__self__.cookies)
            with _transport("GET", "/api/admin/health") as admin:
                self.assertIs(admin, requests.request)

    def test_public_proxy_body_limit(self):
        with patch("services.backend_role.MAX_PUBLIC_RESPONSE_BYTES", 3), patch("services.backend_role.requests.Session.request") as request:
            upstream = request.return_value.__enter__.return_value
            upstream.status_code = 200
            upstream.iter_content.return_value = [b"123", b"4"]
            self.assertEqual(_forward("GET", "/api/buses", [], {}, ORIGIN, TOKEN).status_code, 503)

    def test_heavy_admin_slot_does_not_starve_ingestion(self):
        from services.backend_role import _ADMIN_HEAVY_FORWARD_LIMIT, _ADMIN_FORWARD_LIMIT
        self.assertTrue(_ADMIN_HEAVY_FORWARD_LIMIT.acquire(blocking=False))
        try:
            with patch("services.backend_role.requests.request") as request:
                upstream = request.return_value.__enter__.return_value
                upstream.status_code = 200
                upstream.headers = {}
                upstream.iter_content.return_value = [b'{"ok":true}']
                self.assertEqual(_forward("GET", "/api/admin/ingestion", [], {}, ORIGIN, TOKEN).status_code, 200)
                self.assertEqual(_forward("POST", "/api/admin/forecast-model/train", [], {}, ORIGIN, TOKEN).status_code, 429)
            for _ in range(4):
                self.assertTrue(_ADMIN_FORWARD_LIMIT.acquire(blocking=False))
            try:
                self.assertEqual(_forward("GET", "/api/admin/ingestion", [], {}, ORIGIN, TOKEN).status_code, 429)
            finally:
                for _ in range(4):
                    _ADMIN_FORWARD_LIMIT.release()
        finally:
            _ADMIN_HEAVY_FORWARD_LIMIT.release()

    def test_worker_failure_returns_503(self):
        import requests
        with patch("services.backend_role.requests.Session.request", side_effect=requests.Timeout):
            self.assertEqual(_forward("GET", "/api/buses", [], {}, ORIGIN, TOKEN).status_code, 503)


if __name__ == "__main__":
    unittest.main()

class FleetBreakerTests(unittest.TestCase):
    def test_only_transport_failures_open_circuit(self):
        from services.backend_role import _unavailable
        client = make_app("api")
        with patch("services.backend_role._forward", return_value=JSONResponse({"kind":"sleep"},503)) as call:
            for _ in range(4):
                self.assertEqual(client.get("/api/buses").json()["kind"], "sleep")
            call.return_value = _unavailable()
            for _ in range(4):
                self.assertEqual(client.get("/api/buses").status_code, 503)
            self.assertEqual(call.call_count, 7)
            call.return_value = JSONResponse({"status":"ok"})
            self.assertEqual(client.get("/api/health").status_code, 200)
            self.assertEqual(call.call_count, 8)


class FleetBurstTests(unittest.IsolatedAsyncioTestCase):
    async def test_concurrent_browser_reads_and_worker_recovery(self):
        import asyncio
        import httpx
        from services.backend_role import _unavailable
        api = BackendRoleMiddleware(FastAPI(), ("api", ORIGIN, TOKEN))
        entered, release = asyncio.Event(), asyncio.Event()

        async def forward(fn, method, path, query, headers, origin, token):
            if path == "/api/buses" and not query and not headers.get("x-app-version"):
                entered.set()
                await release.wait()
                return _unavailable()
            return JSONResponse({"private": True})

        with patch("services.backend_role.run_in_threadpool", side_effect=forward) as calls:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=api),
                                         base_url="https://test") as client:
                reads = [asyncio.create_task(client.get(f"/api/buses?_refresh={i}"))
                         for i in range(16)]
                await asyncio.wait_for(entered.wait(), 2)
                self.assertEqual(calls.await_count, 1)
                reads[0].cancel()
                try:
                    for url, headers in [("/api/buses/nearby?lat=1", {}),
                                         ("/api/buses?filter=x", {}),
                                         ("/api/buses", {"x-app-version": "2.1.17"})]:
                        result = await asyncio.wait_for(client.get(url, headers=headers), 2)
                        self.assertTrue(result.json()["private"])
                finally:
                    release.set()
                results = await asyncio.gather(*reads, return_exceptions=True)
                self.assertTrue(all(r.status_code == 503 for r in results[1:]))
                self.assertEqual(api.failures, 1)
                calls.side_effect = None
                calls.return_value = JSONResponse({"count": 15})
                fresh = await asyncio.gather(*(client.get("/api/buses") for _ in range(16)))
                self.assertTrue(all(r.json()["count"] == 15 for r in fresh))
                self.assertEqual(calls.await_count, 5)
                self.assertEqual(api.failures, 0)
                await client.get("/api/buses")
                self.assertEqual(calls.await_count, 6)
