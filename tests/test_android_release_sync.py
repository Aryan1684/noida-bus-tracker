import unittest
from scripts.verify_android_release import matches_release

class ReleaseSyncTests(unittest.TestCase):
    def test_exact_matching_release(self):
        data = {"version":"2.1.5","build_number":22,"sha256":"a"*64,"bytes":55210726}
        self.assertTrue(matches_release(data,"2.1.5",22,"a"*64,55210726))
        for key,value in [("version","2.1.2"),("build_number",19),("sha256","b"*64),("bytes",1)]:
            self.assertFalse(matches_release({**data,key:value},"2.1.5",22,"a"*64,55210726))
