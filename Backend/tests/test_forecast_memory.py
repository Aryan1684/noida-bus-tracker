import pickle
import unittest
from unittest.mock import patch
from services import forecast_training_service as f

class ForecastMemoryTests(unittest.TestCase):
    def test_unchanged_cached_model_reads_metadata_only(self):
        cached={"feature_version":f.FEATURE_VERSION,"model":"test-model"}
        meta={"model_payload":1,"model_trained_at":123}
        with patch.object(f,"_model_cache",cached), patch.object(f,"_model_cache_artifact_at",123), patch.object(f,"_model_cache_checked_at",-100000), patch.object(f,"_read_artifact",return_value=meta) as read:
            self.assertIs(f._load_model(),cached)
            read.assert_called_once_with(include_payload=False)

    def test_changed_model_loads_actual_payload(self):
        cached={"feature_version":f.FEATURE_VERSION,"model":"old"}
        new={"feature_version":f.FEATURE_VERSION,"model":"new"}
        with patch.object(f,"_model_cache",cached), patch.object(f,"_model_cache_artifact_at",123), patch.object(f,"_model_cache_checked_at",-100000), patch.object(f,"_read_artifact",side_effect=[{"model_payload":1,"model_trained_at":456},{"model_payload":pickle.dumps(new),"model_trained_at":456}]) as read:
            self.assertEqual(f._load_model(),new)
            self.assertEqual(f._model_cache_artifact_at,456)
            self.assertEqual(read.call_count,2)
