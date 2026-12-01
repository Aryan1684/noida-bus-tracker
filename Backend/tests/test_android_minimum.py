import sqlite3
import tempfile
import unittest
from contextlib import ExitStack
from unittest.mock import patch
from fastapi import HTTPException
import main

class AndroidMinimumTest(unittest.TestCase):
    def test_announcement_and_minimum_are_independent_and_pinned(self):
        with tempfile.TemporaryDirectory() as folder, ExitStack() as stack:
            def replace(name, **kwargs):
                return stack.enter_context(patch.object(main, name, **kwargs))
            replace("ANALYTICS_DATABASE_URL", new="")
            replace("_maintenance_schema_ready", new=False)
            replace("_maintenance_cache", new={})
            replace("init_analytics_db")
            replace("analytics_connect", side_effect=lambda: sqlite3.connect(folder+"/settings.db"))
            replace("verify_admin_token", side_effect=lambda token:token=="admin")
            release={"latest_version":"2.1.13","minimum_version":"2.0.2","published_sha256":"a"*64,"published_bytes":123}
            live={"version":"2.1.13","sha256":"a"*64,"bytes":123}
            replace("_release_version_policy",side_effect=lambda:dict(release))
            replace("_website_release",side_effect=lambda **kwargs:dict(live))
            verify=replace("_verified_download_version",side_effect=lambda:live["version"])
            def save(version,targets=None,token="admin"):
                return main.set_android_minimum(main.AndroidMinimum(minimum_version=version,required_versions=targets),token)
            with self.assertRaises(HTTPException) as ctx: save("2.1.11",token="guest")
            self.assertEqual(ctx.exception.status_code,401)
            self.assertIsNone(main.public_android_version(main.Response(),"2.1.11")["notice_version"])
            policy=main.set_android_notice(main.AndroidNotice(version="2.1.13",message="New release"),"admin")
            self.assertEqual(policy["notice_version"],"2.1.13")
            self.assertEqual(policy["minimum_version"],"2.0.2")
            save("2.1.11",["2.1.10"])
            self.assertEqual(main.public_android_version(main.Response(),"2.1.10")["minimum_version"],"2.1.13")
            release.update(latest_version="2.1.14")
            live.update(version="2.1.14")
            self.assertEqual(main.public_android_version(main.Response(),"2.1.10")["minimum_version"],"2.1.13")
            self.assertEqual(main.public_android_version(main.Response(),"2.1.11")["notice_version"],"2.1.13")
            main.set_android_notice(main.AndroidNotice(version=None),"admin")
            self.assertIsNone(main.public_android_version(main.Response(),"2.1.11")["notice_version"])
            self.assertEqual(main.read_android_minimum("admin")["minimum_version"],"2.1.11")
            self.assertEqual(save(None,[])["minimum_version"],"2.0.2")
            verify.side_effect=HTTPException(status_code=409,detail="Not synchronized")
            with self.assertRaises(HTTPException): main.set_android_notice(main.AndroidNotice(version="2.1.14"),"admin")
            self.assertIsNone(main.public_android_version(main.Response(),"2.1.11")["notice_version"])

    def test_release_metadata_requires_exact_match(self):
        release={"latest_version":"2.1.13","published_sha256":"a"*64,"published_bytes":123}
        self.assertFalse(main._release_ready(release,{"version":"2.1.11","sha256":"a"*64,"bytes":123}))
        self.assertTrue(main._release_ready(release,{"version":"2.1.13","sha256":"a"*64,"bytes":123}))
