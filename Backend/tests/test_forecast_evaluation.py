import unittest
from services.forecast_training_service import evaluation_metrics
from services.database_health import storage_provider

class EvaluationTests(unittest.TestCase):
    def test_median_and_window_provenance(self):
        def s(t, bus="X"):
            return {"time":t+180,"origin_time":t,"target":[0,0],"baseline":[1000,0],"bus_id":bus}
        result=evaluation_metrics([[100,0],[200,0],[900,0]],[s(2000),s(2060),s(2120,"Y")],[s(1000)],1900,"aiven",2500)
        self.assertEqual(result["model_median_km"],0.2)
        self.assertEqual(result["model_mean_km"],0.4)
        self.assertEqual(result["baseline_median_km"],1)
        self.assertEqual(result["validation_bus_count"],2)
        self.assertEqual(result["validation_span_minutes"],5)
        self.assertEqual(result["provider"],"aiven")

    def test_provider_redacted(self):
        self.assertEqual(storage_provider("postgresql://user:example@demo.aivencloud.com:5432/db"),"aiven")
        self.assertEqual(storage_provider("postgresql://user:example@db.example.supabase.co/db"),"supabase")
