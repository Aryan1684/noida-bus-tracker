import sqlite3
import tempfile
import unittest
from contextlib import ExitStack
from unittest.mock import patch
from fastapi import HTTPException
import main

class AndroidMinimumTest(unittest.TestCase):
    def test_persistent_legacy_card(self):
        with patch.object(main, "_read_season_experience", return_value=main.seasonal_config.schedule([])):
            for _ in range(2):
                slots = main.public_app_experience(main.Response(), "", "Dart/3.10 (dart:io)")["slots"]
                self.assertEqual(slots[0]["title"], "Update available")
                self.assertNotRegex(slots[0]["body"], r"\d+\.\d+")
                self.assertEqual(slots[0]["path"], "about.html")
                self.assertLessEqual(len(slots[0]["body"]), 180)
                self.assertEqual(slots[0]["id"], "android-legacy-update")
            for client, agent in [("configured", "Dart/3.10"), ("", "Mozilla/5.0")]:
                self.assertNotIn("android-legacy-update", [item["id"] for item in main.public_app_experience(main.Response(), client, agent)["slots"]])

    def test_scoped_optional_notice(self):
        offer = dict(version="2.1.26", from_version="2.1.16", message="Optional")
        policy = dict(latest_version="2.1.26", minimum_version="2.1.16", required_versions=[],
                      notice_version="2.1.17", notice_message="Old", download_url="apk", message="Required")
        with patch.object(main, "_optional_release", return_value=offer), patch.object(main, "_get_mobile_version_policy", side_effect=lambda: dict(policy)):
            for n in range(10, 28):
                result = main.public_android_version(main.Response(), f"2.1.{n}")
                self.assertEqual(result["notice_version"], "2.1.26" if 16 <= n < 26 else None)
                if n < 16:
                    self.assertEqual(result["minimum_version"], "2.1.16")

    def test_optional_prompt_on_every_request_without_card(self):
        offer = dict(version="2.1.24", enabled=True, title="Release", body="Details", message="Optional")
        release = dict(latest_version=offer["version"], published_bytes=123, published_sha256="a"*64,
                       optional_release=offer, minimum_version="2.0.2")
        live = dict(version=offer["version"], bytes=123, sha256="b"*64)
        with patch.object(main, "_release_version_policy",return_value=release), patch.object(main,"_website_release",return_value=live), patch.object(main,"_read_season_experience",return_value=main.seasonal_config.schedule([])), patch.object(main,"get_cached_maintenance_settings",return_value={}):
            def status(v): return main.public_android_version(main.Response(), v)
            def cards(): return [r for r in main.public_app_experience(main.Response())["slots"] if r["enabled"] and r["kind"]=="announcement"]
            self.assertFalse(cards())
            self.assertIsNone(status("2.1.17")["notice_version"])
            live["sha256"]=release["published_sha256"]
            for _ in range(2):
                self.assertFalse(cards())
                for v in ("2.1.16","2.1.17","2.1.18","2.1.21"):
                    self.assertEqual(status(v)["minimum_version"],"2.0.2")
                    self.assertEqual(status(v)["notice_version"],"2.1.24")
            self.assertIsNone(status("2.1.24")["notice_version"])
            offer["enabled"]=False
            self.assertFalse(cards())
            self.assertIsNone(status("2.1.17")["notice_version"])

    @patch.object(main,"_optional_release",return_value=None)
    def test_shared_store_builds_ignore_admin_rules_only_for_exact_versions(self, _offer):
        policy = dict(latest_version="2.1.20", minimum_version="2.1.19",
                      required_versions=["2.1.15", "2.1.16", "2.1.17"], target_version="2.1.20",
                      notice_version="2.1.20", notice_message="Update", download_url="apk",
                      message="Required")
        with patch.object(main, "_get_mobile_version_policy", side_effect=lambda: dict(policy)) as read:
            for version in ("2.1.16", "2.1.17"):
                response = main.Response()
                result = main.public_android_version(response, version)
                self.assertEqual(response.headers["Cache-Control"], "no-store")
                self.assertEqual(response.headers["Vary"], "X-App-Version")
                self.assertEqual(result["minimum_version"], main.HARD_ANDROID_MINIMUM)
                self.assertEqual(result["latest_version"], version)
                for field in ("notice_version", "notice_message", "download_url", "message"):
                    self.assertIsNone(result[field])
            read.assert_not_called()
            for version in ("2.1.15", "2.1.18", "2.1.170", None):
                result = main.public_android_version(main.Response(), version)
                self.assertEqual(result["minimum_version"], "2.1.20" if version == "2.1.15" else "2.1.19")
                self.assertEqual(result["notice_version"], "2.1.20")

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

    def test_legacy_notice_updates_manifest_only_and_requires_admin(self):
        import base64
        import json
        from unittest.mock import Mock
        manifest = {"latest_version":"0.0.0","published_version":"2.1.14",
                    "minimum_version":"2.0.2","published_sha256":"a"*64,
                    "published_bytes":123,"download_url":main.WEBSITE_ANDROID_APK,
                    "message":"Disabled"}
        read = Mock(status_code=200)
        read.json.return_value = {"sha":"old-sha","content":base64.b64encode(json.dumps(manifest).encode()).decode()}
        with ExitStack() as stack:
            stack.enter_context(patch.dict(main.os.environ, {"LEGACY_NOTICE_GITHUB_TOKEN":"test-token"}))
            stack.enter_context(patch.object(main,"verify_admin_token",side_effect=lambda token: token=="admin"))
            stack.enter_context(patch.object(main,"_verified_download_version",return_value="2.1.14"))
            stack.enter_context(patch.object(main,"_website_release",return_value={"version":"2.1.14","sha256":"a"*64,"bytes":123}))
            stack.enter_context(patch.object(main,"_get_mobile_version_policy",return_value={}))
            stack.enter_context(patch.object(main,"_mobile_version_policy_cache",new={}))
            stack.enter_context(patch.object(main.requests,"get",return_value=read))
            put = stack.enter_context(patch.object(main.requests,"put",return_value=Mock(status_code=200)))
            with self.assertRaises(HTTPException) as denied:
                main.set_android_legacy_notice(main.AndroidNotice(version="2.1.14"),"guest")
            self.assertEqual(denied.exception.status_code,401)
            put.assert_not_called()
            main.set_android_legacy_notice(main.AndroidNotice(version="2.1.14",message="Update available"),"admin")
            body=put.call_args.kwargs["json"]
            self.assertEqual(body["sha"],"old-sha")
            updated=json.loads(base64.b64decode(body["content"]))
            self.assertEqual(updated,{**manifest,"latest_version":"2.1.14","message":"Update available"})
            main.set_android_legacy_notice(main.AndroidNotice(version=None),"admin")
            cleared=json.loads(base64.b64decode(put.call_args.kwargs["json"]["content"]))
            self.assertEqual(cleared["latest_version"],"0.0.0")
            self.assertEqual(cleared["minimum_version"],manifest["minimum_version"])
            self.assertEqual(cleared["published_version"],manifest["published_version"])
            put.reset_mock()
            with self.assertRaises(HTTPException):
                main.set_android_legacy_notice(main.AndroidNotice(version="2.1.15"),"admin")
            put.assert_not_called()


class AndroidBackendFloorTest(unittest.IsolatedAsyncioTestCase):
    async def test_outdated_requests_blocked_without_affecting_website(self):
        import json
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        from starlette.datastructures import Headers
        def request(path, headers=None, method="GET"):
            return SimpleNamespace(url=SimpleNamespace(path=path), headers=Headers(headers or {}), method=method)
        for headers in ({"X-App-Version":"2.0.1","X-App-Platform":"android"},
                        {"X-App-Version":"1.2.0"},
                        {"User-Agent":"Dart/3.8 (dart:io)"}):
            next_handler = AsyncMock()
            blocked = await main.enforce_maintenance_and_disable_caching(request("/api/buses/nearby",headers),next_handler)
            self.assertEqual(blocked.status_code,503)
            data=json.loads(blocked.body)
            self.assertTrue(data["update_required"])
            self.assertEqual(data["minimum_version"],"2.0.2")
            self.assertEqual(data["download_url"],main.WEBSITE_ANDROID_APK)
            next_handler.assert_not_awaited()
            notice=await main.enforce_maintenance_and_disable_caching(request("/api/maintenance",headers),next_handler)
            self.assertEqual(notice.status_code,200)
            self.assertTrue(json.loads(notice.body)["enabled"])
        for headers in ({"X-App-Version":"2.0.2","X-App-Platform":"android"},
                        {"X-App-Version":"2.1.14","User-Agent":"Dart/3.8 (dart:io)"},
                        {"User-Agent":"Mozilla/5.0","Origin":"https://noidabus.netlify.app"},
                        {}):
            next_handler=AsyncMock(return_value=main.Response(status_code=200))
            with patch.object(main,"get_cached_maintenance_settings",return_value={"enabled":False}):
                allowed=await main.enforce_maintenance_and_disable_caching(request("/api/buses/nearby",headers),next_handler)
            self.assertEqual(allowed.status_code,200)
            next_handler.assert_awaited_once()
        old={"X-App-Version":"2.0.1","X-App-Platform":"android"}
        for path in ("/api/android-version","/api/admin/android-version","/api/livez","/api/feedback"):
            next_handler=AsyncMock(return_value=main.Response(status_code=200))
            allowed=await main.enforce_maintenance_and_disable_caching(request(path,old),next_handler)
            self.assertEqual(allowed.status_code,200)

    def test_minimum_cannot_fall_below_202_when_manifest_unavailable(self):
        with patch.object(main,"_release_version_policy",return_value={"latest_version":"2.1.14","minimum_version":"1.0.0"}), patch.object(main,"get_cached_maintenance_settings",return_value={}), patch.object(main,"_website_release",return_value=None):
            self.assertEqual(main._get_mobile_version_policy()["minimum_version"],"2.0.2")
