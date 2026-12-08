import unittest
from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

from services import feedback_receipts as receipts
from main import (FeedbackSubmission, ReceiptLookup, ReceiptUpdate,
                  submit_feedback, feedback_status, admin_feedback_status)
from fastapi import HTTPException


class FeedbackReceiptsTests(unittest.TestCase):
    def test_references_are_unpredictable_and_validated(self):
        values = {receipts.new_reference() for _ in range(100)}
        self.assertEqual(len(values), 100)
        self.assertTrue(all(receipts.valid_reference(value) for value in values))
        self.assertFalse(receipts.valid_reference("' OR 1=1"))
        self.assertFalse(receipts.valid_reference("0" * 31))

    def test_without_persistent_db_receipt_tracking_is_not_claimed(self):
        with patch.object(receipts, "DATABASE_URL", ""):
            self.assertFalse(receipts.register_receipt("a" * 32, "feedback"))
            with self.assertRaises(RuntimeError):
                receipts.lookup_receipt("a" * 32)

    def test_provider_acceptance_not_failed_by_tracking_outage(self):
        reference = "b" * 32
        payload = FeedbackSubmission(rating="5", feedback_type="general", message="Thanks")
        with patch("main.submit_web3forms", return_value={"success": True}) as submit, \
             patch.object(receipts, "new_reference", return_value=reference), \
             patch.object(receipts, "register_receipt", return_value=False):
            result = submit_feedback(payload)
        self.assertEqual(result, {"success": True, "reference": reference, "tracking_available": False})
        self.assertEqual(submit.call_args.args[1]["reference"], reference)

    def test_provider_failure_never_registers_receipt(self):
        payload = FeedbackSubmission(rating="5", feedback_type="general", message="Thanks")
        with patch("main.submit_web3forms", side_effect=HTTPException(status_code=502)), \
             patch.object(receipts, "register_receipt") as register:
            with self.assertRaises(HTTPException):
                submit_feedback(payload)
            register.assert_not_called()

    def test_public_lookup_missing_and_storage_failure(self):
        payload = ReceiptLookup(reference="a" * 32)
        with patch.object(receipts, "lookup_receipt", return_value=None):
            with self.assertRaises(HTTPException) as ctx:
                feedback_status(payload)
            self.assertEqual(ctx.exception.status_code, 404)
        with patch.object(receipts, "lookup_receipt", side_effect=RuntimeError):
            with self.assertRaises(HTTPException) as ctx:
                feedback_status(payload)
            self.assertEqual(ctx.exception.status_code, 503)

    def test_admin_update_requires_token_and_valid_stage(self):
        payload = ReceiptUpdate(reference="a" * 32, status="released")
        with patch("main.verify_admin_token", return_value=False), \
             patch.object(receipts, "update_receipt") as update:
            with self.assertRaises(HTTPException) as ctx:
                admin_feedback_status(payload, "invalid")
            self.assertEqual(ctx.exception.status_code, 401)
            update.assert_not_called()
        with patch("main.verify_admin_token", return_value=True):
            with self.assertRaises(HTTPException) as ctx:
                admin_feedback_status(ReceiptUpdate(reference="a" * 32,status="invented"), "valid")
            self.assertEqual(ctx.exception.status_code, 422)

    def test_only_status_metadata_is_returned(self):
        conn = MagicMock()
        cursor = conn.__enter__.return_value.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = ("feedback", "under_review", datetime(2026, 12, 8, tzinfo=timezone.utc))
        with patch.object(receipts, "_ensure_schema", return_value=True), \
             patch.object(receipts, "_connect", return_value=conn):
            data = receipts.lookup_receipt("a" * 32)
        self.assertEqual(set(data), {"reference","kind","status","updated_at"})
        self.assertEqual(data["status"], "under_review")
        self.assertEqual(cursor.execute.call_args.args[1], ("a" * 32,))


if __name__ == "__main__":
    unittest.main()
