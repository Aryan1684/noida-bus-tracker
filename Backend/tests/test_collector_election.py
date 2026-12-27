import os
from unittest import TestCase
from unittest.mock import Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.responses import JSONResponse
from services.backend_role import BackendRoleMiddleware, TOKEN_HEADER, _unavailable
from services.collector_guard import CollectorElection, LeaseBusy


class ElectionTests(TestCase):
    def test_wait_for_owner_then_start_once(self):
        election = CollectorElection()
        activate = Mock()
        with patch("services.collector_guard.start_collector_guard",
                   side_effect=[LeaseBusy(), OSError(), True]), patch.object(election.stopped, "wait") as wait:
            election.run("db", activate)
        self.assertTrue(election.ready.is_set())
        activate.assert_called_once()
        self.assertEqual([x.args[0] for x in wait.call_args_list], [10, 30])
        election.stop()
        self.assertFalse(election.ready.is_set())
        election.run("db", activate)
        activate.assert_called_once()

    def test_passive_never_serves_empty_fleet(self):
        election = CollectorElection()
        app = FastAPI()
        for path in ("/api/livez", "/api/buses"):
            app.add_api_route(path, lambda: {"ok": True})
        token = "a"*40
        client = TestClient(BackendRoleMiddleware(app, ("processing", "", token), election=election))
        self.assertEqual(client.get("/api/livez").status_code, 200)
        self.assertEqual(client.get("/api/buses").status_code, 404)
        headers = {TOKEN_HEADER:token}
        response = client.get("/api/buses", headers=headers)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.headers["X-Tracker-Passive"], "1")
        election.ready.set()
        self.assertEqual(client.get("/api/buses", headers=headers).status_code, 200)

    @patch.dict(os.environ, TRACKER_BACKUP_WORKER_URL="https://secondary.example")
    def test_only_retry_public_reads_and_remember_leader(self):
        api = BackendRoleMiddleware(FastAPI(), ("api", "https://first.example", "x"*40))
        with TestClient(api) as client, patch("services.backend_role._forward") as forward:
            forward.side_effect = [_unavailable(), JSONResponse({}), JSONResponse({}),
                                   JSONResponse({"maintenance": True},503), JSONResponse({},429)]
            for path, code in [("buses",200),("health",200),("buses",503),("buses/nearby",429)]:
                self.assertEqual(client.get("/api/"+path).status_code, code)
            self.assertEqual([c.args[4] for c in forward.call_args_list],
                             ["https://first.example"] + ["https://secondary.example"]*4)
            forward.side_effect = [_unavailable()]
            with patch("services.backend_role.verify_admin_token", return_value=True):
                self.assertEqual(client.post("/api/admin/forecast-model/train").status_code, 503)
            self.assertEqual(forward.call_count, 6)

    def test_reject_insecure_secondary(self):
        for url in ("http://test.example", "https://first.example", "https://a:b@host.example"):
            with patch.dict(os.environ, TRACKER_BACKUP_WORKER_URL=url), self.assertRaises(ValueError):
                BackendRoleMiddleware(FastAPI(), ("api", "https://first.example", "x"*40))
