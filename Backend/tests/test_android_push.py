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
        with patch.object(push, "setup_issue", return_value="Missing credentials"), self.assertRaises(HTTPException) as exc:
            push.send(self.msg, "test")
        self.assertEqual(exc.exception.status_code, 503)

    def test_latest_installation_report(self):
        for visitor,state in [("a","allowed"),("b","granted"),("a","revoked"),("b","granted"),("c","later")]:
            push.db._write_event("notification_permission", path="/mobile", visitor_id=visitor,
                                 source="android", metadata={"permission_status":state})
        self.assertEqual(push.dashboard("test")["permissions"],dict(allowed=1,denied=0,skipped=1,revoked=1,unasked=0))

    def test_download_clicks_reset_at_ist_midnight(self):
        from datetime import datetime, timezone
        db = push.db
        for visitor in ("a","a","b"):
            db._write_event("apk_download_clicked", visitor_id=visitor)
        with db._connect() as conn:
            conn.execute("UPDATE analytics_events SET event_time='2026-12-30T18:30:00Z'")
            conn.execute("UPDATE analytics_events SET event_time='2026-12-30T18:29:59Z' WHERE visitor_id='b'")
        data = db.audience_download_summary(now=datetime(2026,12,31,tzinfo=timezone.utc))
        self.assertEqual((data["download_clicks_today"], data["download_visitors_today"]), (2,1))
        self.assertEqual(data["apk_download_clicks_all_time"],3)

    def test_verification_never_broadcasts(self):
        with patch.dict(push.os.environ, {"FCM_SERVICE_ACCOUNT_JSON":"fixture"}), patch.object(push,"credentials"), patch.object(push.requests,"get") as get, patch.object(push,"deliver") as mock:
            get.return_value.json.return_value = {"firebase_android_client_key":"AIza"+"x"*35}
            self.assertEqual(push.setup_issue(), "")
            self.assertTrue(mock.call_args.kwargs["validate_only"])

    def test_render_column_labels_only_for_exact_key(self):
        with patch.dict(push.os.environ, {"Key":"OTHER", "Value":"example"}, clear=True):
            self.assertEqual(push.service_account_json(), "")
            push.os.environ["Key"] = "FCM_SERVICE_ACCOUNT_JSON"
            self.assertEqual(push.service_account_json(), "example")
            push.os.environ["FCM_SERVICE_ACCOUNT_JSON"] = "preferred"
            self.assertEqual(push.service_account_json(), "preferred")

    def test_once(self):
        with patch.object(push, "setup_issue", return_value=""), patch.object(push, "deliver", return_value=True) as mock:
            push.send(self.msg, "test")
            with self.assertRaises(HTTPException) as exc:
                push.send(self.msg, "test")
            self.assertEqual(exc.exception.status_code, 409)
            mock.assert_called_once()
            self.assertEqual(push.dashboard("test")["history"][0]["status"], "Accepted by FCM")
