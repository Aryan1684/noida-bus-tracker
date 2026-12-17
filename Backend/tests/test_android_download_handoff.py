import unittest
from unittest.mock import patch
import main

class DownloadHandoffTests(unittest.TestCase):
    def test_redirect_works_even_when_analytics_fails(self):
        with patch.object(main,"record_event",side_effect=RuntimeError("offline")), patch.object(main,"_website_release",return_value=None):
            r=main.android_download_handoff("2.1.16")
        self.assertEqual(r.status_code,307)
        self.assertEqual(r.headers["location"],main.WEBSITE_ANDROID_APK)
    def test_count_is_not_linked_to_person_or_install(self):
        with patch.object(main,"record_event") as record, patch.object(main,"_website_release",return_value=None):
            r=main.android_download_handoff("2.1.16")
        record.assert_called_once_with("apk_download_requested",path="/downloads",source="web",metadata={"requested_version":"2.1.16"})
        self.assertEqual(r.status_code,307)

    def test_after_migration_redirects_to_direct_apk(self):
        with patch.object(main,"record_event"), patch.object(main,"_website_release",return_value={"migration":True}):
            r=main.android_download_handoff("2.1.16")
        self.assertEqual(r.headers["location"],main.WEBSITE_ANDROID_INSTALL_APK)
