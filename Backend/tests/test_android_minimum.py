import sqlite3
import tempfile
import unittest
from contextlib import ExitStack
from unittest.mock import patch

from fastapi import HTTPException
import main


class AndroidMinimumTest(unittest.TestCase):
    def test_admin_floor_persists_and_resets(self):
        with tempfile.TemporaryDirectory() as folder, ExitStack() as stack:
            def replace(name, **kwargs):
                return stack.enter_context(patch.object(main, name, **kwargs))

            replace("ANALYTICS_DATABASE_URL", new="")
            replace("_maintenance_schema_ready", new=False)
            replace("_maintenance_cache", new={})
            replace("init_analytics_db")
            replace("analytics_connect", side_effect=lambda: sqlite3.connect(folder + "/settings.db"))
            replace("verify_admin_token", side_effect=lambda token: token == "admin")
            release = {"latest_version": "2.0.0", "minimum_version": "1.0.0"}
            replace("_release_version_policy", side_effect=lambda: dict(release))
            lookup = stack.enter_context(patch.object(main.requests, "get"))
            lookup.return_value.json.return_value = {"body": "App version: 1.10.0"}
            def save(version, token="admin"):
                return main.set_android_minimum(main.AndroidMinimum(minimum_version=version), token)
            with self.assertRaises(HTTPException) as error:
                save("1.9.0", "guest")
            self.assertEqual(error.exception.status_code, 401)
            with self.assertRaises(HTTPException):
                save("2.0.0")
            self.assertEqual(save("1.10.0")["minimum_version"], "1.10.0")
            main._maintenance_cache.clear()
            main.refresh_maintenance_cache()
            self.assertEqual(main.read_android_minimum("admin")["minimum_version"], "1.10.0")
            self.assertEqual(save(None)["minimum_version"], "1.0.0")

            rule = main.AndroidMinimum(minimum_version="1.0.0", required_versions=["1.9.0"])
            main.set_android_minimum(rule, "admin")
            self.assertEqual(main.public_android_version(main.Response(), "1.9.0")["minimum_version"], "2.0.0")
            self.assertEqual(main.public_android_version(main.Response(), "1.8.0")["minimum_version"], "1.0.0")
            self.assertEqual(main.public_android_version(main.Response(), "1.8.0")["latest_version"], "2.0.0")
            with self.assertRaises(HTTPException):
                main.set_android_minimum(main.AndroidMinimum(minimum_version=None, required_versions=["2.0.0"]), "admin")
