import os
from unittest import TestCase
from unittest.mock import patch
from fastapi import FastAPI
from fastapi.testclient import TestClient
from services.backend_role import BackendRoleMiddleware, TOKEN_HEADER


class StandbyReadTests(TestCase):
    @patch.dict(os.environ, STANDBY_READ_TOKEN="a"*48)
    def test_scoped_access(self):
        app = FastAPI()
        for path in ["/api/buses", "/api/buses/nearby", "/api/admin/fleet"]:
            app.add_api_route(path, lambda: {"count": 0})
        config = ("processing", "", "b"*48)
        headers = {TOKEN_HEADER: "a"*48}
        awake = True
        client = TestClient(BackendRoleMiddleware(app, config, cache_allowed=lambda: awake))
        self.assertEqual(client.get("/api/buses", headers=headers).status_code, 200)
        self.assertEqual(client.get("/api/admin/fleet", headers=headers).status_code, 404)
        self.assertEqual(client.get("/api/buses").status_code, 404)
        awake = False
        self.assertEqual(client.get("/api/buses/nearby", headers=headers).status_code, 503)
        self.assertEqual(client.get("/api/buses/nearby", headers={TOKEN_HEADER:"b"*48}).status_code, 200)
        with self.assertRaises(ValueError):
            BackendRoleMiddleware(app, ("processing", "", "a"*48))
