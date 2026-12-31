import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi import HTTPException
from services import android_push as push



class AndroidPushTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        for ctx in (patch.multiple(push.db, DATABASE_URL="", SQLITE_PATH=tmp.name+"/events.db", _initialized=False),
                    patch.object(push.db, "verify_admin_token", side_effect=lambda v: v == "test")):
            ctx.start()
            self.addCleanup(ctx.stop)
        self.msg = push.Message(id=uuid4(), title="Trip update", body="Test only")

    def test_admin_required(self):
        for fn in (lambda: push.dashboard(None), lambda: push.send(self.msg, "bad")):
            with self.assertRaises(HTTPException) as exc:
                fn()
            self.assertEqual(exc.exception.status_code, 401)

    def test_disabled(self):
        with patch.object(push, "ready", return_value=False), self.assertRaises(HTTPException) as exc:
            push.send(self.msg, "test")
        self.assertEqual(exc.exception.status_code, 503)

    def test_latest_installation_report(self):
        for visitor,state in [("a","allowed"),("b","granted"),("a","revoked"),("b","granted"),("c","later")]:
            push.db._write_event("notification_permission", path="/mobile", visitor_id=visitor,
                                 source="android", metadata={"permission_status":state})
        self.assertEqual(push.dashboard("test")["permissions"],dict(allowed=1,denied=0,skipped=1,revoked=1,unasked=0))

    def test_once(self):
        with patch.object(push, "ready", return_value=True), patch.object(push, "deliver", return_value=True) as mock:
            push.send(self.msg, "test")
            with self.assertRaises(HTTPException) as exc:
                push.send(self.msg, "test")
            self.assertEqual(exc.exception.status_code, 409)
            mock.assert_called_once()
            self.assertEqual(push.dashboard("test")["history"][0]["status"], "Accepted by FCM")
