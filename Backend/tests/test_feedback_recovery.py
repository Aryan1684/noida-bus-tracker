import unittest
from unittest.mock import patch, Mock
from fastapi import HTTPException
import main
from services import feedback_email

class FeedbackRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.payload=main.FeedbackSubmission(rating="5",feedback_type="bug",message="Test only")
    @patch("main.feedback_receipts.save_received",return_value=True)
    @patch("main.feedback_email.send_admin_feedback",return_value=True)
    @patch("main.submit_web3forms",side_effect=HTTPException(502,"unavailable"))
    def test_primary_failure_uses_admin_email(self,primary,fallback,receipt):
        result=main.submit_feedback(self.payload)
        self.assertTrue(result["success"])
        fallback.assert_called_once_with(result["reference"],"5","bug","Test only",None)
        receipt.assert_called_once_with(result["reference"])
    @patch("main.feedback_receipts.save_received")
    @patch("main.feedback_email.send_admin_feedback",return_value=False)
    @patch("main.submit_web3forms",side_effect=HTTPException(502,"unavailable"))
    def test_both_email_channels_fail(self,primary,fallback,receipt):
        with self.assertRaises(HTTPException) as error:
            main.submit_feedback(self.payload)
        self.assertEqual(error.exception.status_code,503)
        receipt.assert_not_called()
    @patch("main.feedback_receipts.save_received",side_effect=RuntimeError)
    @patch("main.feedback_email.send_admin_feedback")
    @patch("main.submit_web3forms",return_value={"success":True})
    def test_primary_success_without_receipt_database(self,primary,fallback,receipt):
        self.assertEqual(main.submit_feedback(self.payload),{"success":True})
        fallback.assert_not_called()
    @patch("main.feedback_receipts.save_received",return_value=True)
    @patch("main.feedback_email.send_admin_feedback")
    @patch("main.submit_web3forms",return_value={"success":True})
    def test_primary_success_skips_fallback(self,primary,fallback,receipt):
        result=main.submit_feedback(self.payload)
        receipt.assert_called_once_with(result["reference"])
        fallback.assert_not_called()
    @patch("main.submit_web3forms")
    def test_blank_message_rejected(self,email):
        with self.assertRaises(HTTPException) as error:
            main.submit_feedback(main.FeedbackSubmission(rating="5",feedback_type="bug",message="   "))
        self.assertEqual(error.exception.status_code,422)
        email.assert_not_called()
    @patch("services.feedback_email._config",return_value=("test-key","sender@example.test","admin@example.test"))
    @patch("services.feedback_email.requests.post")
    def test_fallback_requires_provider_acceptance(self,post,config):
        response=Mock(ok=True);response.json.return_value={"id":"provider-test-id"};post.return_value=response
        self.assertTrue(feedback_email.send_admin_feedback("ref","5","bug","test"))
        self.assertEqual(post.call_args.kwargs["json"]["to"],["admin@example.test"])
        self.assertIn("ref",post.call_args.kwargs["json"]["text"])
        response.json.return_value={}
        self.assertFalse(feedback_email.send_admin_feedback("ref","5","bug","test"))
    @patch("services.feedback_email._config",return_value=("","",""))
    @patch("services.feedback_email.requests.post")
    def test_unconfigured_fallback_does_not_send(self,post,config):
        self.assertFalse(feedback_email.send_admin_feedback("ref","5","bug","test"))
        post.assert_not_called()
