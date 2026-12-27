import os
import threading
import time

from services.gps_service import refresh_noida_electric_buses, capture_live_snapshot, get_direct_bus_histories, merge_persisted_history, configure_snapshot_night_mode
from services.history_config import GPS_HISTORY_SECONDS

INTERVAL_SECONDS = max(30, int(os.getenv("GPS_REFRESH_INTERVAL_SECONDS", "30")))
GPS_DB_SYNC_SECONDS = max(15, int(os.getenv("GPS_DB_SYNC_INTERVAL_SECONDS", "15")))
GPS_HYDRATION_SECONDS = max(120, int(os.getenv("GPS_HISTORY_HYDRATION_SECONDS", "300")))
GPS_CLEANUP_SECONDS = max(60, int(os.getenv("GPS_CLEANUP_INTERVAL_SECONDS", "300")))
FORECAST_TRAIN_CHECK_SECONDS = max(60, int(os.getenv("FORECAST_TRAIN_CHECK_SECONDS", "120")))
NIGHT_GPS_SECONDS = 300
NIGHT_DB_SYNC_SECONDS = 300
NIGHT_HYDRATION_SECONDS = 900
NIGHT_CLEANUP_SECONDS = 900
MODE_CHECK_SECONDS = 1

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
_night_mode = lambda: False


def night_optimization_active():
    return bool(_night_mode())


def optimization_status(night=None):
    night = night_optimization_active() if night is None else bool(night)
    return {"active": night, "gps_collection_seconds": NIGHT_GPS_SECONDS if night else INTERVAL_SECONDS,
            "database_sync_seconds": NIGHT_DB_SYNC_SECONDS if night else GPS_DB_SYNC_SECONDS,
            "history_hydration_seconds": NIGHT_HYDRATION_SECONDS if night else GPS_HYDRATION_SECONDS,
            "cleanup_seconds": NIGHT_CLEANUP_SECONDS if night else GPS_CLEANUP_SECONDS,
            "automatic_training_paused": night,
            "training_eligibility_check_seconds": None if night else FORECAST_TRAIN_CHECK_SECONDS,
            "mode_check_seconds": MODE_CHECK_SECONDS}


def _wait_for_cycle(event, seconds, night):
    """Interrupt a long night wait on a schedule boundary or admin override."""
    deadline = time.monotonic() + max(0, seconds)
    while not event.is_set():
        if night_optimization_active() != night:
            return
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return
        if event.wait(min(MODE_CHECK_SECONDS, remaining)):
            return


def _run(enrich=None):
    global _latest_capture
    while not _stop_event.is_set():
        if _paused():
            _stop_event.wait(5)
            continue
        night = night_optimization_active()
        interval = NIGHT_GPS_SECONDS if night else INTERVAL_SECONDS
        started = time.monotonic()
        try:
            captured = capture_live_snapshot()
            with _snapshot_lock:
                _latest_capture = captured
                _snapshot_ready.set()
        except Exception as error:
            print(f"GPS capture failed: {type(error).__name__}", flush=True)
        _wait_for_cycle(_stop_event, max(1, interval - (time.monotonic() - started)), night)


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
                from services.route_observations import record_snapshot, refresh_preferences
                record_snapshot(buses)
                refresh_preferences()
            except Exception as error:
                print(f"Route observation persistence failed: {type(error).__name__}", flush=True)
        except Exception as error:
            print(f"GPS enrichment failed: {type(error).__name__}", flush=True)


def _run_history_sync():
    from services.ml_prediction_service import record_positions, load_histories
    committed = set()
    last_hydrated = 0.0
    last_cleanup = 0.0
    previous_night = None
    while not _stop_event.is_set():
        if _paused():
            _stop_event.wait(5)
            continue
        night = night_optimization_active()
        hydration_interval = NIGHT_HYDRATION_SECONDS if night else GPS_HYDRATION_SECONDS
        cleanup_interval = NIGHT_CLEANUP_SECONDS if night else GPS_CLEANUP_SECONDS
        sync_interval = NIGHT_DB_SYNC_SECONDS if night else GPS_DB_SYNC_SECONDS
        # On wake, hydrate and flush immediately rather than inheriting the
        # overnight timer. Raw history remains genuine and unchanged.
        if previous_night is True and not night:
            last_hydrated = 0.0
            last_cleanup = 0.0
        previous_night = night
        try:
            # Rehydrate periodically, including after a database outage or worker restart.
            if time.monotonic() - last_hydrated >= hydration_interval or last_hydrated == 0:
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
            cleanup = last_cleanup == 0 or time.monotonic() - last_cleanup >= cleanup_interval
            record_positions(pending, cleanup=cleanup)
            committed.update(keys)
            if cleanup:
                last_cleanup = time.monotonic()
        except Exception as error:
            print(f"GPS history persistence failed: {type(error).__name__}", flush=True)
        _wait_for_cycle(_stop_event, sync_interval, night)


def external_training():
    return os.getenv("EXTERNAL_FORECAST_TRAINER") == "1"


def run_external_trainer(night_mode, paused):
    global _night_mode, _paused
    _night_mode = night_mode
    _paused = paused
    _run_forecast_training(trainer_only=True)


def _run_forecast_training(trainer_only=False):
    reader_only = external_training() and not trainer_only
    print("Forecast model reader started" if reader_only else "Forecast trainer started", flush=True)
    while not _training_stop_event.is_set():
        if _paused():
            _training_stop_event.wait(5)
            continue
        night = night_optimization_active()
        if night:
            _wait_for_cycle(_training_stop_event, NIGHT_DB_SYNC_SECONDS, True)
            continue
        try:
            from services.forecast_training_service import train_forecast_model, forecast_model_status, _load_model, feature_upgrade_due, RETRAIN_INTERVAL_SECONDS
            if not trainer_only:
                _load_model()
            if reader_only:
                _wait_for_cycle(_training_stop_event, FORECAST_TRAIN_CHECK_SECONDS, night)
                continue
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
        _wait_for_cycle(_training_stop_event, FORECAST_TRAIN_CHECK_SECONDS, night)


def start_collector(enrich=None, paused=None, night_mode=None):
    global _thread, _training_thread, _processing_thread, _history_thread, _paused, _night_mode
    _paused = paused or (lambda: False)
    _night_mode = night_mode or (lambda: False)
    configure_snapshot_night_mode(night_optimization_active, NIGHT_GPS_SECONDS + 60)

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
            name="forecast-model-reader" if external_training() else "forecast-model-trainer",
            daemon=True,
        )
        _training_thread.start()


def stop_collector():
    _stop_event.set()
    _training_stop_event.set()


def collector_running():
    return bool(_thread and _thread.is_alive())
