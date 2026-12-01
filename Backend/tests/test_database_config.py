import unittest
from services.database_config import get_database_config

class DatabaseConfigTests(unittest.TestCase):
    def test_legacy_unchanged(self):
        cfg = get_database_config({"DATABASE_URL":"old"})
        self.assertEqual(cfg["ml"],"old")
        self.assertEqual(cfg["analytics"],"old")
        self.assertFalse(cfg["cutover"])

    def test_staged_then_cutover(self):
        env={"DATABASE_URL":"old","ANALYTICS_DATABASE_URL":"analytics","ML_DATABASE_URL":"new"}
        self.assertEqual(get_database_config(env)["ml"],"old")
        cfg=get_database_config({**env,"ML_DATABASE_CUTOVER":"1"})
        self.assertEqual(cfg["ml"],"new")
        self.assertEqual(cfg["analytics"],"analytics")
        self.assertEqual(cfg["source"],"old")

    def test_guard(self):
        with self.assertRaises(ValueError):
            get_database_config({"DATABASE_URL":"old","ML_DATABASE_CUTOVER":"1"})
        with self.assertRaises(ValueError):
            get_database_config({"DATABASE_URL":"old","ML_DATABASE_URL":"old","ML_DATABASE_CUTOVER":"1"})

    def test_no_legacy_uses_analytics_as_source(self):
        cfg=get_database_config({"ANALYTICS_DATABASE_URL":"old","ML_DATABASE_URL":"new","ML_DATABASE_CUTOVER":"1"})
        self.assertEqual(cfg["source"],"old")
