"""Dedicated training process. No HTTP listener, analytics workers or GPS collector."""
import os

TRAINER_LOCK = 138244607


def run():
    if os.getenv("EXTERNAL_FORECAST_TRAINER") != "1":
        raise SystemExit("Enable external training on the collector first")
    for name in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ[name] = "1"
    # Import the schedule reader without executing any FastAPI lifecycle hooks.
    os.environ["BACKEND_ROLE"] = "monolith"
    import main
    from services.collector_guard import start_collector_guard
    from services.prediction_collector import run_external_trainer
    if not main.ANALYTICS_DATABASE_URL or not main.DATABASE_CONFIG["ml"]:
        raise SystemExit("Trainer requires shared PostgreSQL databases")
    start_collector_guard(main.DATABASE_CONFIG["ml"], lock_id=TRAINER_LOCK)
    main.start_maintenance_status_refresh()
    run_external_trainer(main._night_optimization_active,
                         lambda: bool(main._maintenance_last_error))


if __name__ == "__main__":
    run()
