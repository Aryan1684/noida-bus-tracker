import json
import unittest
from unittest.mock import patch, MagicMock
from fastapi import HTTPException
import main
from services import feedback_receipts as receipts

REF="a"*32

class FeedbackStatusTests(unittest.TestCase):
    def test_reason_validation(self):
        for reason in (None,"","  ","x"*501):
            with self.assertRaises(ValueError):
                receipts.validate_status("rejected",reason)
        self.assertEqual(receipts.validate_status("rejected","  Outside scope.  "),"Outside scope.")
        self.assertIsNone(receipts.validate_status("planned","Old reason"))
    @patch("main.verify_admin_token",return_value=False)
    @patch("main.feedback_receipts.update_receipt")
    def test_rejection_requires_admin(self,update,verify):
        with self.assertRaises(HTTPException) as error:
            main.admin_feedback_status(main.FeedbackStatusUpdate(reference=REF,status="rejected",rejection_reason="Outside scope"),None)
        self.assertEqual(error.exception.status_code,401)
        update.assert_not_called()
    @patch("main.verify_admin_token",return_value=True)
    @patch("main.feedback_receipts.update_receipt")
    def test_rejection_requires_reason(self,update,verify):
        with self.assertRaises(HTTPException) as error:
            main.admin_feedback_status(main.FeedbackStatusUpdate(reference=REF,status="rejected",rejection_reason="  "),"test")
        self.assertEqual(error.exception.status_code,422)
        update.assert_not_called()
    @patch("main.verify_admin_token",return_value=True)
    @patch("main.feedback_receipts.update_receipt")
    def test_admin_saves_rejection(self,update,verify):
        update.return_value={"reference":REF,"status":"rejected","updated_at":123,"rejection_reason":"Outside scope"}
        result=main.admin_feedback_status(main.FeedbackStatusUpdate(reference=REF,status="rejected",rejection_reason=" Outside scope "),"test")
        update.assert_called_once_with(REF,"rejected","Outside scope")
        self.assertEqual(result["rejection_reason"],"Outside scope")
    @patch("main.feedback_receipts.get_receipt")
    def test_public_tracking_shows_rejection(self,get):
        get.return_value={"reference":REF,"status":"rejected","updated_at":123,"rejection_reason":"Outside scope"}
        response=main.feedback_status(REF)
        self.assertEqual(json.loads(response.body)["rejection_reason"],"Outside scope")
        self.assertEqual(response.headers["cache-control"],"no-store")
    @patch.object(receipts,"DATABASE_URL","test")
    @patch.object(receipts,"_ensure")
    @patch.object(receipts,"_connect")
    def test_non_rejected_clears_reason(self,connect,ensure):
        conn=connect.return_value
        cur=conn.cursor.return_value
        cur.rowcount=1
        result=receipts.update_receipt(REF,"under_review","Old reason")
        self.assertIsNone(result["rejection_reason"])
        self.assertEqual(cur.execute.call_args.args[1][2],None)
        conn.commit.assert_called_once()
    @patch.object(receipts,"_ready",False)
    def test_existing_receipt_schema_migration(self):
        conn=MagicMock()
        with patch.object(receipts,"secure_tracker_table"):
            receipts._ensure(conn)
        commands=[call.args[0] for call in conn.cursor.return_value.execute.call_args_list]
        self.assertTrue(any("ADD COLUMN IF NOT EXISTS rejection_reason" in sql for sql in commands))
