import unittest
from unittest.mock import patch
from services import ml_database_migration as m

class MigrationTests(unittest.TestCase):
    def test_only_four_operational_tables(self):
        self.assertEqual(set(m.TABLE_COLUMNS),{"bus_positions","gps_validation_log","ingestion_log","forecast_model_artifacts"})

    def test_never_same_destination(self):
        with self.assertRaises(ValueError):
            m.migrate("same","same")

    def test_cutover_requires_success(self):
        with patch.object(m,"CONFIG",{"cutover":True,"source":"old","target":"new"}),patch.object(m,"_ready",False),patch.object(m,"_last_attempt",0.0),patch.object(m,"_status",{}),patch.object(m,"migrate",side_effect=OSError("private connection detail")):
            with self.assertRaisesRegex(RuntimeError,"has not completed"):
                m.ensure_migrated()
            self.assertFalse(m._ready)
            self.assertEqual(m.migration_status()["state"],"failed")

    def test_cutover_ready_after_verification(self):
        with patch.object(m,"CONFIG",{"cutover":True,"source":"old","target":"new"}),patch.object(m,"_ready",False),patch.object(m,"_last_attempt",0.0),patch.object(m,"_status",{}),patch.object(m,"migrate",return_value={"bus_positions":10}) as migrate:
            m.ensure_migrated()
            m.ensure_migrated()
            migrate.assert_called_once_with("old","new")
            self.assertEqual(m.migration_status()["state"],"ready")
