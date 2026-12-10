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
        response=Mock(ok=True);response.json.return_value={"messageId":"provider-test-id"};post.return_value=response
        self.assertTrue(feedback_email.send_admin_feedback("ref","5","bug","test"))
        self.assertEqual(post.call_args.kwargs["json"]["to"],[{"email":"admin@example.test"}])
        self.assertIn("ref",post.call_args.kwargs["json"]["textContent"])
        response.json.return_value={}
        self.assertFalse(feedback_email.send_admin_feedback("ref","5","bug","test"))
    @patch("services.feedback_email._config",return_value=("","",""))
    @patch("services.feedback_email.requests.post")
    def test_unconfigured_fallback_does_not_send(self,post,config):
        self.assertFalse(feedback_email.send_admin_feedback("ref","5","bug","test"))
        post.assert_not_called()

    @patch("main.feedback_email.send_acknowledgement",return_value="unavailable")
    @patch("main.feedback_receipts.save_received",return_value=True)
    @patch("main.submit_web3forms",return_value={"success":True})
    def test_contact_feedback_survives_ack_failure(self,primary,receipt,ack):
        payload=main.ContactFeedbackSubmission(rating="5",feedback_type="feature",message="Test",email="user@example.com")
        result=main.submit_contact_feedback(payload)
        self.assertTrue(result["success"])
        self.assertEqual(result["acknowledgement"],"unavailable")
        self.assertEqual(primary.call_args.args[1]["email"],"user@example.com")
        ack.assert_called_once_with("user@example.com",result["reference"],True)

    def test_email_required_and_valid(self):
        from pydantic import ValidationError
        for args in ({},{"email":"not-an-email"}):
            with self.assertRaises(ValidationError):
                main.ContactFeedbackSubmission(rating="5",feedback_type="feature",message="Test",**args)

    def test_acknowledgement_rate_limit(self):
        now=[0]
        gate=feedback_email.AcknowledgementGate(clock=lambda:now[0])
        self.assertTrue(gate.claim("user@example.com"))
        self.assertFalse(gate.claim("USER@example.com"))
        for i in range(19):
            self.assertTrue(gate.claim(f"user{i}@example.com"))
        self.assertFalse(gate.claim("next@example.com"))
        now[0]=3600
        self.assertTrue(gate.claim("user@example.com"))

    def test_recipient_cooldown_is_thirty_minutes(self):
        now=[0]
        gate=feedback_email.AcknowledgementGate(clock=lambda:now[0])
        self.assertTrue(gate.claim("user@example.com"))
        now[0]=1799
        self.assertFalse(gate.claim("USER@example.com"))
        now[0]=1800
        self.assertTrue(gate.claim("user@example.com"))
        now[0]=3600
        self.assertTrue(gate.claim("user@example.com"))
        now[0]=3601
        self.assertFalse(gate.claim("user@example.com"))
