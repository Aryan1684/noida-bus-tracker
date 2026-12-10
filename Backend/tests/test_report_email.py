import unittest
from unittest.mock import patch, Mock
from fastapi import HTTPException
import main
from services import feedback_email

class BusReportEmailTests(unittest.TestCase):
    def setUp(self):
        self.report=main.ReportSubmission(bus_id="TEST-BUS",report_type="not_moving",
            value="Bus is not moving",note="Test only",consent="accepted",time="test-time")

    @patch("main.feedback_email.send_admin_report")
    @patch("main.submit_web3forms",return_value={"success":True})
    def test_primary_success_no_duplicate_mail(self,primary,fallback):
        self.assertEqual(main.submit_report(self.report),{"success":True})
        self.assertEqual(primary.call_args.args[1]["bus_id"],"TEST-BUS")
        fallback.assert_not_called()

    @patch("main.feedback_email.send_acknowledgement")
    @patch("main.feedback_email.send_admin_report",return_value=True)
    @patch("main.submit_web3forms",side_effect=HTTPException(502,"unavailable"))
    def test_fallback_delivers_anonymous_report(self,primary,fallback,ack):
        self.assertEqual(main.submit_report(self.report),{"success":True})
        fallback.assert_called_once_with("TEST-BUS","not_moving","Bus is not moving","Test only","test-time")
        ack.assert_not_called()

    @patch("main.feedback_email.send_admin_report",return_value=False)
    @patch("main.submit_web3forms",side_effect=HTTPException(502,"unavailable"))
    def test_both_providers_fail(self,primary,fallback):
        with self.assertRaises(HTTPException) as error:
            main.submit_report(self.report)
        self.assertEqual(error.exception.status_code,503)

    @patch("main.submit_web3forms",return_value={"success":True})
    def test_legacy_android_consent(self,primary):
        self.assertTrue(main.submit_report(self.report.model_copy(update={"consent":"yes"}))["success"])

    @patch("main.submit_web3forms")
    def test_invalid_report_rejected(self,primary):
        for update in ({"bus_id":" "},{"report_type":" "},{"consent":"no"}):
            with self.assertRaises(HTTPException) as error:
                main.submit_report(self.report.model_copy(update=update))
            self.assertEqual(error.exception.status_code,422)
        primary.assert_not_called()

    @patch("services.feedback_email._config",return_value=("test-key","sender@example.test","admin@example.test"))
    @patch("services.feedback_email.requests.post")
    def test_brevo_report_mail_payload(self,post,config):
        response=Mock(ok=True)
        response.json.return_value={"messageId":"test-id"}
        post.return_value=response
        self.assertTrue(feedback_email.send_admin_report("TEST-BUS","not_moving","No movement","Test only","test-time"))
        data=post.call_args.kwargs["json"]
        self.assertEqual(data["to"],[{"email":"admin@example.test"}])
        self.assertEqual(data["subject"],"Noida Bus Tracker - Bus Report")
        self.assertIn("TEST-BUS",data["textContent"])
        self.assertIn("Test only",data["textContent"])
        self.assertNotIn("replyTo",data)
        response.json.return_value={}
        self.assertFalse(feedback_email.send_admin_report("TEST-BUS","not_moving"))
