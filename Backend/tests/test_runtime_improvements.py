from unittest import TestCase
from unittest.mock import patch, Mock
import os
import time
import json

from fastapi.testclient import TestClient
import main
from services import payloads, shared_state, runtime_metrics, analytics_service


class RuntimeTests(TestCase):
    def setUp(self):
        self.client = TestClient(main.app)

    def test_fleet_fast_json_matches_standard_encoding_and_preserves_fallback(self):
        from datetime import datetime
        from fastapi.encoders import jsonable_encoder
        from starlette.responses import JSONResponse
        data = {"buses": [{"bus_id": "दिल्ली", "speed_history": [{"speed": 12.5}]}]}
        encode = main._fleet_endpoint(lambda: data)
        self.assertEqual(encode().body, JSONResponse(jsonable_encoder(data)).body)
        data["at"] = datetime(2026, 12, 1)
        self.assertIs(encode(), data)
        sleep = JSONResponse({"maintenance": True}, status_code=503)
        self.assertIs(main._fleet_endpoint(lambda: sleep)(), sleep)

    def test_fleet_brotli_and_gzip(self):
        bus = dict(bus_id="A", latitude=28.5, longitude=77.4, gps_fix_time=time.time(), extra="x"*5000)
        with patch("main.get_direct_snapshot_status", return_value={"state":"available"}), \
                patch("main.get_processed_buses", return_value=[bus]):
            for accept, encoding in [("br", "br"), ("br;q=0, gzip", "gzip"), ("identity", None)]:
                response = self.client.get("/api/buses", headers={"Accept-Encoding":accept})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.headers.get("content-encoding"), encoding)
                self.assertEqual(response.json()["buses"][0]["bus_id"], "A")
        self.assertIn("p95_ms", runtime_metrics.latency()["/api/buses"])

    def test_old_and_compressed_models(self):
        old = b"legacy"*2048
        self.assertEqual(payloads.decode_model(old), old)
        with patch.dict(os.environ, COMPRESS_MODEL_UPLOADS="1"):
            compressed = payloads.encode_model(old)
        self.assertLess(len(compressed), len(old))
        self.assertEqual(payloads.decode_model(compressed), old)

    def test_roles(self):
        from argon2 import PasswordHasher
        hasher = PasswordHasher(memory_cost=19456, time_cost=2, parallelism=1)
        with patch.dict(os.environ, ADMIN_TOKEN_HASH=hasher.hash("owner"),
                        MONITOR_TOKEN_HASH=hasher.hash("observer"), ADMIN_TOKEN="retired"):
            self.assertFalse(analytics_service.verify_admin_token("retired"))
            self.assertTrue(analytics_service.verify_admin_token("owner"))
            headers = {"X-Admin-Token": "observer"}
            self.assertEqual(self.client.get("/api/admin/traffic", headers=headers).status_code, 200)
            self.assertEqual(self.client.get("/api/admin/maintenance", headers=headers).status_code, 401)

    def test_retry_is_not_redelivered(self):
        cache = Mock()
        payload = Mock()
        payload.model_dump_json.return_value = "one"
        deliver = Mock(return_value={"success":True})
        with patch.dict(os.environ, TRACKER_REDIS_URL="redis://unused"), \
                patch.object(shared_state, "redis_client", return_value=cache):
            cache.set.return_value = None
            shared_state.submit_once("a"*32, payload, deliver)
            saved = cache.set.call_args.args[1]
            self.assertNotIn("one", saved)
            cache.set.return_value = saved
            self.assertTrue(shared_state.submit_once("a"*32, payload, deliver)["success"])
            payload.model_dump_json.return_value = "two"
            with self.assertRaises(main.HTTPException) as conflict:
                shared_state.submit_once("a"*32, payload, deliver)
            self.assertEqual(conflict.exception.status_code, 409)
            deliver.assert_called_once()

    def test_cache_failure_opens_breaker(self):
        with patch.object(shared_state, "_retry_at", 0), patch.object(shared_state, "_client") as r, \
                patch.dict(os.environ, TRACKER_REDIS_URL="redis://unused"):
            r.get.side_effect = TimeoutError
            self.assertIsNone(shared_state.read_place("Delhi"))
            self.assertIsNone(shared_state.read_place("Noida"))
            r.get.assert_called_once()

    def test_rate_limit_without_sending(self):
        from starlette.responses import JSONResponse
        client = TestClient(shared_state.SubmissionLimit(JSONResponse({})))
        for _ in range(60):
            self.assertEqual(client.post("/api/report").status_code, 200)
        self.assertEqual(client.post("/api/report").status_code, 429)

    def test_feedback_retry_with_json_key(self):
        # Browser clients can send a body key without requiring a new CORS header.
        body = dict(rating="5", email="reader@example.com", feedback_type="feature",
                    message="more routes", idempotency_key="b"*32)
        store = {}
        def save(key, value, **options):
            old = store.get(key)
            if not (old and options.get("nx")):
                store[key] = value
            return old if options.get("get") else True
        with patch.dict(os.environ, TRACKER_REDIS_URL="redis://unused"), \
             patch.object(shared_state, "redis_client") as redis, \
             patch.object(main, "_deliver_feedback", return_value={"success":True}) as send:
            redis.return_value.set.side_effect = save
            for _ in range(2):
                self.assertEqual(self.client.post("/api/feedback/v2", json=body).status_code, 200)
            send.assert_called_once()
            self.assertNotIn(body["email"], str(store))
            self.assertNotIn(body["message"], str(store))
