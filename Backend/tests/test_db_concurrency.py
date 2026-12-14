import unittest
from unittest.mock import patch, Mock
from services import db_concurrency as d
from services import ml_prediction_service as ml

class LockError(Exception):
    sqlstate = "40P01"

class ConcurrencyTests(unittest.TestCase):
    def test_retry_whole_operation_only_for_known_contention(self):
        work=Mock(side_effect=[LockError(),LockError(),"ok"])
        with patch.object(d.time,"sleep"):
            self.assertEqual(d.retry_contention(work)(),"ok")
        self.assertEqual(work.call_count,3)
        work=Mock(side_effect=OSError("uncertain commit"))
        with self.assertRaises(OSError):
            d.retry_contention(work)()
        self.assertEqual(work.call_count,1)

    def test_retry_bound(self):
        work=Mock(side_effect=LockError())
        with patch.object(d.time,"sleep"), self.assertRaises(LockError):
            d.retry_contention(work)()
        self.assertEqual(work.call_count,3)

    def test_failed_schema_closes_connection_and_remains_uninitialized(self):
        conn=Mock()
        conn.cursor.side_effect=ValueError("schema error")
        with patch.object(ml,"DATABASE_URL","placeholder"), patch.object(ml,"_initialized",False), patch.object(ml,"ensure_migrated"), patch("psycopg.connect",return_value=conn):
            with self.assertRaises(ValueError):
                ml._connect()
            self.assertFalse(ml._initialized)
        conn.close.assert_called_once()
