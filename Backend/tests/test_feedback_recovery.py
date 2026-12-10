import unittest
from unittest.mock import patch
from fastapi import HTTPException
import main

class FeedbackRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.payload=main.FeedbackSubmission(rating="5",feedback_type="bug",message="Test only")
    @patch("main.feedback_receipts.save_submission",return_value=True)
    @patch("main.submit_web3forms",side_effect=HTTPException(502,"unavailable"))
    def test_email_failure_keeps_durable_feedback(self,email,save):
        result=main.submit_feedback(self.payload)
        self.assertTrue(result["success"])
        self.assertRegex(result["reference"],r"^[a-f0-9]{32}$")
        save.assert_called_once_with(result["reference"],"5","bug","Test only")
    @patch("main.feedback_receipts.save_submission",return_value=False)
    @patch("main.submit_web3forms",side_effect=HTTPException(502,"unavailable"))
    def test_both_channels_fail(self,email,save):
        with self.assertRaises(HTTPException) as error:
            main.submit_feedback(self.payload)
        self.assertEqual(error.exception.status_code,503)
    @patch("main.feedback_receipts.save_submission",side_effect=RuntimeError)
    @patch("main.feedback_receipts.save_received",return_value=False)
    @patch("main.submit_web3forms",return_value={"success":True})
    def test_email_fallback_without_database(self,email,receipt,save):
        self.assertEqual(main.submit_feedback(self.payload),{"success":True})
    @patch("main.feedback_receipts.save_submission",return_value=True)
    @patch("main.feedback_receipts.mark_email_delivered")
    @patch("main.submit_web3forms",return_value={"success":True})
    def test_both_channels_success(self,email,mark,save):
        result=main.submit_feedback(self.payload)
        mark.assert_called_once_with(result["reference"])
    @patch("main.verify_admin_token",return_value=False)
    @patch("main.feedback_receipts.list_inbox")
    def test_inbox_requires_admin(self,listing,verify):
        with self.assertRaises(HTTPException) as error:
            main.admin_feedback_inbox(limit=30,before_time=None,before_reference=None,x_admin_token=None)
        self.assertEqual(error.exception.status_code,401)
        listing.assert_not_called()
    @patch("main.submit_web3forms")
    def test_blank_message_rejected(self,email):
        with self.assertRaises(HTTPException) as error:
            main.submit_feedback(main.FeedbackSubmission(rating="5",feedback_type="bug",message="   "))
        self.assertEqual(error.exception.status_code,422)
        email.assert_not_called()
