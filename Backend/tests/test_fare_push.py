import unittest
from pydantic import ValidationError
from services.push_alerts import Alert, message


class FarePushTests(unittest.TestCase):
    def test_destination(self):
        alert = Alert(title="Fare update", body="Check estimate", version="2.1.27",
                      destination="fare_calculator")
        data = message(alert)["data"]
        self.assertEqual(data["destination"], "fare_calculator")
        self.assertEqual(data["version"], "2.1.27")

    def test_default_unchanged(self):
        self.assertNotIn("destination", message(Alert(title="Hi", body="Hello"))["data"])

    def test_reject_url(self):
        with self.assertRaises(ValidationError):
            Alert(title="Hi", body="Hello", destination="https://example.com")
