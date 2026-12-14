import os
import threading
import time

from services.gps_service import refresh_noida_electric_buses, capture_live_snapshot, get_direct_bus_histories, merge_persisted_history
from services.history_config import GPS_HISTORY_SECONDS

INTERVAL_SECONDS = max(30, int(os.getenv("GPS_REFRESH_INTERVAL_SECONDS", "30")))
GPS_DB_SYNC_SECONDS = max(15, int(os.getenv("GPS_DB_SYNC_INTERVAL_SECONDS", "15")))
GPS_HYDRATION_SECONDS = max(120, int(os.getenv("GPS_HISTORY_HYDRATION_SECONDS", "300")))
GPS_CLEANUP_SECONDS = max(60, int(os.getenv("GPS_CLEANUP_INTERVAL_SECONDS", "300")))
FORECAST_TRAIN_CHECK_SECONDS = max(60, int(os.getenv("FORECAST_TRAIN_CHECK_SECONDS", "120")))

_stop_event = threading.Event()
_training_stop_event = threading.Event()
_thread = None
_training_thread = None
_history_thread = None
_processing_thread = None
_snapshot_ready = threading.Event()
_snapshot_lock = threading.Lock()
_latest_capture = None
_paused = lambda: False


def _run(enrich=None):
    global _latest_capture
    while not _stop_event.is_set():
        if _paused():
            _stop_event.wait(5)
            continue
        started = time.monotonic()
        try:
            captured = capture_live_snapshot()
            with _snapshot_lock:
                _latest_capture = captured
                _snapshot_ready.set()
        except Exception as error:
            print(f"GPS capture failed: {type(error).__name__}", flush=True)
        _stop_event.wait(max(1, INTERVAL_SECONDS - (time.monotonic() - started)))


def _run_processing(enrich):
    while not _stop_event.is_set():
        if _paused():
            _stop_event.wait(5)
            continue
        if not _snapshot_ready.wait(timeout=1):
            continue
        with _snapshot_lock:
            captured = _latest_capture
            _snapshot_ready.clear()
        if captured is None or _paused():
            continue
        try:
            buses = refresh_noida_electric_buses(enrich=enrich, captured=captured)
            try:
                from services.route_observations import record_snapshot
                record_snapshot(buses)
            except Exception as error:
                print(f"Route observation persistence failed: {type(error).__name__}", flush=True)
        except Exception as error:
            print(f"GPS enrichment failed: {type(error).__name__}", flush=True)


def _run_history_sync():
    from services.ml_prediction_service import record_positions, load_histories
    committed = set()
    last_hydrated = 0.0
    last_cleanup = 0.0
    while not _stop_event.is_set():
        if _paused():
            _stop_event.wait(5)
            continue
        try:
            # Rehydrate periodically, including after a database outage or worker restart.
            if time.monotonic() - last_hydrated >= GPS_HYDRATION_SECONDS or last_hydrated == 0:
                merge_persisted_history(load_histories())
                last_hydrated = time.monotonic()
        except Exception as error:
            print(f"GPS history hydration failed: {type(error).__name__}", flush=True)
        try:
            cutoff = time.time() - GPS_HISTORY_SECONDS
            committed = {key for key in committed if key[1] >= cutoff}
            pending = []
            keys = set()
            for bus_id, points in get_direct_bus_histories().items():
                for point in points:
                    if not point.get("source_timestamp"):
                        continue
                    key = (bus_id, point["time"])
                    if key not in committed:
                        pending.append({**point, "bus_id": bus_id, "timestamp": point["source_timestamp"]})
                        keys.add(key)
            cleanup = last_cleanup == 0 or time.monotonic() - last_cleanup >= GPS_CLEANUP_SECONDS
            record_positions(pending, cleanup=cleanup)
            committed.update(keys)
            if cleanup:
                last_cleanup = time.monotonic()
        except Exception as error:
            print(f"GPS history persistence failed: {type(error).__name__}", flush=True)
        _stop_event.wait(GPS_DB_SYNC_SECONDS)


def _run_forecast_training():
    print("Forecast model trainer thread started", flush=True)
    while not _training_stop_event.is_set():
        if _paused():
            _training_stop_event.wait(5)
            continue
        try:
            from services.forecast_training_service import train_forecast_model, forecast_model_status, _load_model, feature_upgrade_due, RETRAIN_INTERVAL_SECONDS
            _load_model()
            status = forecast_model_status()
            age = time.time() - float(status.get("trained_at") or 0)
            from services.database_config import CONFIG
            from services.database_health import storage_provider
            evaluation = status.get("last_evaluation") or {}
            needs_aiven_evaluation = (CONFIG["cutover"] and storage_provider(CONFIG["ml"]) == "aiven"
                                      and evaluation.get("provider") != "aiven"
                                      and status.get("status") != "storage_unavailable")
            if needs_aiven_evaluation or feature_upgrade_due(status) or not status.get("active") or age >= RETRAIN_INTERVAL_SECONDS:
                result = train_forecast_model(force=needs_aiven_evaluation)
                print(f"Forecast training attempt: {result.get('status')}", flush=True)
                if result.get("evaluation"):
                    import json
                    print("Forecast evaluation: " + json.dumps(result["evaluation"], allow_nan=False), flush=True)
        except Exception as error:
            print(f"Forecast training check failed: {type(error).__name__}", flush=True)
        _training_stop_event.wait(FORECAST_TRAIN_CHECK_SECONDS)


def start_collector(enrich=None, paused=None):
    global _thread, _training_thread, _processing_thread, _history_thread, _paused
    _paused = paused or (lambda: False)

    _stop_event.clear()
    _training_stop_event.clear()

    if not (_thread and _thread.is_alive()):
        _thread = threading.Thread(
            target=_run,
            args=(enrich,),
            name="live-gps-collector",
            daemon=True,
        )
        _thread.start()

    if not (_processing_thread and _processing_thread.is_alive()):
        _processing_thread = threading.Thread(target=_run_processing, args=(enrich,), name="gps-enrichment", daemon=True)
        _processing_thread.start()
    if not (_history_thread and _history_thread.is_alive()):
        _history_thread = threading.Thread(target=_run_history_sync, name="gps-history-sync", daemon=True)
        _history_thread.start()

    if not (_training_thread and _training_thread.is_alive()):
        _training_thread = threading.Thread(
            target=_run_forecast_training,
            name="forecast-model-trainer",
            daemon=True,
        )
        _training_thread.start()


def stop_collector():
    _stop_event.set()
    _training_stop_event.set()


def collector_running():
    return bool(_thread and _thread.is_alive())
