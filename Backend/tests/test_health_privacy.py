import asyncio
import unittest
from unittest.mock import patch
from fastapi import HTTPException
import main

class HealthPrivacyTests(unittest.TestCase):
    def test_public_is_allowlisted(self):
        with patch.object(main,"_health_details",return_value={"status":"ok","snapshot_age_seconds":5,"bus_count":109,"database_health":{"ml":{"provider":"aiven"}},"admin_configured":True}):
            self.assertEqual(asyncio.run(main.api_health()),{"status":"ok","snapshot_age_seconds":5,"bus_count":109})

    def test_admin_requires_token(self):
        with patch.object(main,"verify_admin_token",return_value=False):
            with self.assertRaises(HTTPException) as ctx:
                main.admin_health(None)
            self.assertEqual(ctx.exception.status_code,401)

    def test_admin_retains_diagnostics(self):
        details={"status":"ok","database_health":{"ml":{"provider":"aiven"}}}
        with patch.object(main,"verify_admin_token",return_value=True),patch.object(main,"_health_details",return_value=details):
            self.assertEqual(main.admin_health("test"),details)
