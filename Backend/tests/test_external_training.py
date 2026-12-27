import os
import unittest
from unittest.mock import patch, Mock
from services import prediction_collector as collector
from services import forecast_training_service as forecast


class IsolationTests(unittest.TestCase):
    def cycle(self, dedicated):
        stop = Mock()
        stop.is_set.side_effect = [False, True]
        with patch.dict(os.environ, EXTERNAL_FORECAST_TRAINER="1"), \
             patch.object(collector, "_training_stop_event", stop), \
             patch.object(collector, "_wait_for_cycle"), \
             patch.object(forecast, "_load_model") as load, \
             patch.object(forecast, "forecast_model_status", return_value={"active":False}), \
             patch.object(forecast, "train_forecast_model", return_value={}) as train:
            collector._run_forecast_training(trainer_only=dedicated)
            return load.call_count, train.call_count

    def test_reader_only(self):
        self.assertEqual(self.cycle(False), (1, 0))

    def test_trainer_only(self):
        self.assertEqual(self.cycle(True), (0, 1))

    def test_guard_and_manual_training(self):
        import forecast_worker
        import main
        from services.collector_guard import COLLECTOR_LOCK
        self.assertNotEqual(forecast_worker.TRAINER_LOCK, COLLECTOR_LOCK)
        with patch.dict(os.environ, EXTERNAL_FORECAST_TRAINER="1"), \
             patch.object(main, "verify_admin_token", return_value=True), \
             patch.object(main, "_night_optimization_active", return_value=False), \
             patch.object(main, "train_forecast_model") as train:
            with self.assertRaises(main.HTTPException) as err:
                main.admin_train_forecast_model("test")
            self.assertEqual(err.exception.status_code, 409)
            train.assert_not_called()
