import unittest
import sqlite3
from unittest.mock import Mock, patch

from services.forecast_training_service import build_training_samples, _clean_history, predict_three_minute


def make_history(count=40, start=1800000000.0, interval=60):
    return [
        {
            "time": start + index * interval,
            "latitude": 28.50 + index * 0.0001,
            "longitude": 77.40 + index * 0.00008,
            "speed": 20 + (index % 3),
        }
        for index in range(count)
    ]


class ForecastTrainingTests(unittest.TestCase):
    def test_training_samples_have_feature_shape_and_three_minute_targets(self):
        samples = build_training_samples({"TEST-BUS": make_history()})
        self.assertGreater(len(samples), 10)
        self.assertEqual(len(samples[0]["features"]), 58)
        self.assertEqual(len(samples[0]["target"]), 2)

    def test_forecast_behind_current_heading_is_withheld(self):
        model = Mock()
        model.predict.return_value = [(400, 0)]
        with patch("services.forecast_training_service._load_model", return_value={"model": model}):
            self.assertIsNotNone(predict_three_minute(make_history(), packet_heading=359))
            self.assertIsNone(predict_three_minute(make_history(), packet_heading=180))
            self.assertIsNotNone(predict_three_minute(make_history()))

    def test_duplicate_timestamps_are_deduplicated(self):
        history = make_history(8)
        duplicate = dict(history[3])
        duplicate["latitude"] += 0.00001
        history.append(duplicate)
        cleaned = _clean_history(history)
        timestamps = [point["time"] for point in cleaned]
        self.assertEqual(len(timestamps), len(set(timestamps)))

    def test_samples_are_chronologically_sorted(self):
        histories = {
            "BUS-A": make_history(24),
            "BUS-B": make_history(24, start=1800010000.0),
        }
        samples = build_training_samples(histories)
        times = [sample["time"] for sample in samples]
        self.assertEqual(times, sorted(times))


    def test_training_loader_streams_24_hours_plus_warmup(self):
        from services import forecast_training_service as f
        now = 1800000000.0
        conn = sqlite3.connect(":memory:")
        conn.execute("CREATE TABLE bus_positions(id INTEGER PRIMARY KEY, bus_id TEXT, event_time REAL, latitude REAL, longitude REAL, speed REAL)")
        points=make_history(1681,start=now-28*3600)
        conn.executemany("INSERT INTO bus_positions(bus_id,event_time,latitude,longitude,speed) VALUES(?,?,?,?,?)",
                         [("BUS",p["time"],p["latitude"],p["longitude"],p["speed"]) for p in points])
        with patch.object(f,"DATABASE_URL",None),patch.object(f,"_connect",return_value=conn),patch.object(f.time,"time",return_value=now):
            train,val,count,span,cutoff=f._load_training_samples()
        self.assertEqual(f.LOOKBACK_SECONDS,86400)
        self.assertGreater(count,1000)
        self.assertEqual(span,86400)
        self.assertTrue(all(now-86400<=s["origin_time"] and s["time"]<cutoff for s in train))
        self.assertTrue(all(s["origin_time"]>=cutoff for s in val))
        self.assertAlmostEqual(train[0]["features"][-7],1.0)  # 240-minute coverage
        self.assertEqual(f.TARGET_TOLERANCE_SECONDS,30)

    def test_configured_window_does_not_claim_existing_model_was_retrained(self):
        from services import forecast_training_service as f
        with patch.object(f, "_read_artifact", return_value=None):
            self.assertEqual(f.forecast_model_status()["training_history_minutes"],1440)
        artifact = dict(model_payload=b"existing",model_trained_at=1,training_samples=6000,validation_samples=2000,
                        model_mae_km=.2,baseline_mae_km=.3,last_attempt_at=1,last_attempt_status="promoted",
                        last_attempt_samples=8000,last_attempt_model_mae_km=.2,last_attempt_baseline_mae_km=.3,
                        last_evaluation={},model_evaluation={})
        with patch.object(f, "_read_artifact", return_value=artifact):
            status=f.forecast_model_status()
        self.assertEqual(status["training_history_minutes"],1440)
        self.assertIsNone(status["active_model_training_history_minutes"])
        self.assertTrue(status["active"])


    def test_four_hour_features_causal_and_use_older_than_45_minutes(self):
        from services import forecast_training_service as f
        history = make_history(241)
        changed = [dict(p) for p in history]
        for p in changed[:150]:
            p["speed"] = 45
        a = f._feature_vector(history,240)
        b = f._feature_vector(changed,240)
        self.assertEqual(a[:44], b[:44])  # base + 5/15/45 minute windows
        self.assertNotEqual(a[44:], b[44:])
        self.assertEqual(a, f._feature_vector(history+make_history(10,start=history[-1]["time"]+60),240))
        self.assertEqual(len(f._feature_vector(history,240,feature_version=1)),23)

    def test_live_model_receives_same_features_as_training(self):
        from services import forecast_training_service as f
        history=make_history(241)
        model=Mock()
        model.predict.return_value=[(50,50)]
        with patch.object(f,"_load_model",return_value={"model":model,"feature_version":2}):
            result=f.predict_three_minute(history)
        self.assertTrue(result["context_enabled"])
        self.assertEqual(result["input_window_minutes"],240)
        self.assertEqual(result["observed_history_span_minutes"],240)
        self.assertEqual(model.predict.call_args.args[0][0],f._feature_vector(history,240))

    def test_partial_context_does_not_fake_coverage_and_gaps_not_bridged(self):
        from services import forecast_training_service as f
        history=make_history(6)
        history[0]["time"] -= 7200
        features=f._long_context_features(history,5)
        self.assertLess(features[-7],.02)
        self.assertEqual(len(features),35)

    def test_forecast_is_anchored_to_exact_current_packet(self):
        from services import forecast_training_service as f
        history=make_history(241)
        last=history[-1]
        bus=dict(last,bus_id="BUS",gps_fix_time=last["time"],speed_valid=True)
        model=Mock()
        model.predict.return_value=[(50,50)]
        with patch.object(f,"_model_cache",{"model":model,"feature_version":2}):
            result=f.forecast_for_fix(bus,history,now=last["time"])
            self.assertTrue(f.forecast_matches_fix(result,bus,last["time"]))
            self.assertEqual(result["target_fix_time"],last["time"]+180)
            self.assertIsNone(f.forecast_for_fix(dict(bus,gps_fix_time=last["time"]+30),history,now=last["time"]+30))
            self.assertIsNone(f.forecast_for_fix(bus,history,now=last["time"]+121))

    def test_legacy_model_is_explicit_fallback(self):
        from services import forecast_training_service as f
        model=Mock()
        model.predict.return_value=[(50,50)]
        with patch.object(f,"_load_model",return_value={"model":model,"feature_version":1}):
            result=f.predict_three_minute(make_history(241))
        self.assertFalse(result["context_enabled"])
        self.assertEqual(result["input_window_minutes"],45)
        self.assertEqual(len(model.predict.call_args.args[0][0]),23)
        self.assertTrue(f.feature_upgrade_due({"active":True,"model_version":1,"last_attempt_at":1},now=1000))
        self.assertFalse(f.feature_upgrade_due({"active":True,"model_version":1,"last_attempt_at":900},now=1000))


if __name__ == "__main__":
    unittest.main()
