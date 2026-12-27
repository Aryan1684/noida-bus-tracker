import json
import os
import unittest
from unittest.mock import Mock, patch

from services.ml_prediction_service import _insert_validation_batch


def batch(size):
    stages = ["identity_valid", "signal_available", "timestamp_received",
              "coordinates_valid", "speed_valid", "deduplicated", "ordered",
              "plausible_transition", "visible"]
    rows = []
    for i in range(size):
        bus = f"UP70PT{i:04}"
        details = str({"bus_id": bus, "stages": stages if i % 2 else stages + ["extra"]})
        rows.append(("2026-12-27T12:00:00.000000+00:00", bus, bus, "accepted", "accepted",
                     1700000000 + i, 28.5, 77.4, details))
    return rows


def params(rows, enabled):
    cursor = Mock()
    with patch.dict(os.environ, COMPACT_GPS_AUDIT=str(enabled)):
        _insert_validation_batch(cursor, rows)
    cursor.execute.assert_called_once()
    return cursor.execute.call_args.args


class AuditTests(unittest.TestCase):
    def test_exact_round_trip_and_bound_values(self):
        rows = batch(100)
        rows += [("2026-12-27T12:00:00.000000+00:00", None, "O'Reilly", "rejected",
                  "invalid", None, None, None, detail)
                 for detail in ("{}", "हिंदी", "a, 'stages': b, 'stages': c")]
        sql, packed = params(rows, 1)
        self.assertNotIn("O'Reilly", sql)
        self.assertEqual(sql.count("%s"), len(packed))
        stamp, suffixes, *fields, prefixes, indexes = packed
        details = [p + suffixes[i-1] for p, i in zip(prefixes, indexes)]
        self.assertEqual(([stamp] * len(rows), *fields, details), params(rows, 0)[1])

    def test_small_batch_and_switch(self):
        self.assertEqual(params(batch(7), 1), params(batch(7), 0))
        self.assertNotEqual(params(batch(8), 1), params(batch(8), 0))

    def test_repeated_trace_parameter_size(self):
        sizes = [len(json.dumps(params(batch(100), flag)[1]).encode()) for flag in (0, 1)]
        self.assertLess(sizes[1], sizes[0] // 2)
