"""One-time transactional copy of operational data only; never deletes source rows."""
import hashlib
import threading
import time
from services.database_config import CONFIG
from services.table_security import secure_tracker_table
from services.db_concurrency import ML_SCHEMA_LOCK

TABLE_COLUMNS = {
    "bus_positions": [
        "id",
        "bus_id",
        "source_timestamp",
        "event_time",
        "latitude",
        "longitude",
        "speed"
    ],
    "gps_validation_log": [
        "id",
        "recorded_at",
        "bus_id",
        "upstream_id",
        "status",
        "reason",
        "event_timestamp",
        "latitude",
        "longitude",
        "details"
    ],
    "ingestion_log": [
        "id",
        "recorded_at",
        "buses_received",
        "buses_accepted",
        "buses_rejected",
        "avg_gps_age_seconds",
        "upstream_latency_ms",
        "anomalies_detected"
    ],
    "forecast_model_artifacts": [
        "model_key",
        "model_payload",
        "model_trained_at",
        "training_samples",
        "validation_samples",
        "model_mae_km",
        "baseline_mae_km",
        "last_attempt_at",
        "last_attempt_status",
        "last_attempt_samples",
        "last_attempt_model_mae_km",
        "last_attempt_baseline_mae_km"
    ]
}
TABLE_DDL = {
    "bus_positions": "CREATE TABLE IF NOT EXISTS public.bus_positions (\nid BIGSERIAL PRIMARY KEY,\nbus_id VARCHAR(80) NOT NULL,\nsource_timestamp TEXT NOT NULL DEFAULT '',\nevent_time DOUBLE PRECISION NOT NULL,\nlatitude DOUBLE PRECISION NOT NULL,\nlongitude DOUBLE PRECISION NOT NULL,\nspeed DOUBLE PRECISION,\nUNIQUE (bus_id, source_timestamp, latitude, longitude)\n)",
    "gps_validation_log": "CREATE TABLE IF NOT EXISTS public.gps_validation_log (\nid BIGSERIAL PRIMARY KEY,\nrecorded_at TEXT NOT NULL,\nbus_id VARCHAR(80),\nupstream_id TEXT,\nstatus VARCHAR(20) NOT NULL,\nreason TEXT NOT NULL,\nevent_timestamp TEXT,\nlatitude DOUBLE PRECISION,\nlongitude DOUBLE PRECISION,\ndetails TEXT\n)",
    "ingestion_log": "CREATE TABLE IF NOT EXISTS public.ingestion_log (\nid BIGSERIAL PRIMARY KEY,\nrecorded_at TEXT NOT NULL,\nbuses_received INTEGER NOT NULL,\nbuses_accepted INTEGER NOT NULL,\nbuses_rejected INTEGER NOT NULL,\navg_gps_age_seconds DOUBLE PRECISION,\nupstream_latency_ms DOUBLE PRECISION,\nanomalies_detected INTEGER NOT NULL DEFAULT 0\n)",
    "forecast_model_artifacts": "CREATE TABLE IF NOT EXISTS public.forecast_model_artifacts (\nmodel_key VARCHAR(80) PRIMARY KEY,\nmodel_payload BYTEA,\nmodel_trained_at DOUBLE PRECISION,\ntraining_samples INTEGER NOT NULL DEFAULT 0,\nvalidation_samples INTEGER NOT NULL DEFAULT 0,\nmodel_mae_km DOUBLE PRECISION,\nbaseline_mae_km DOUBLE PRECISION,\nlast_attempt_at DOUBLE PRECISION,\nlast_attempt_status VARCHAR(50),\nlast_attempt_samples INTEGER,\nlast_attempt_model_mae_km DOUBLE PRECISION,\nlast_attempt_baseline_mae_km DOUBLE PRECISION\n)"
}
MARKER = "tracker_ml_migration_v1"
_lock = threading.Lock()
_ready = False
_last_attempt = 0.0
_status = {"state": "pending" if CONFIG["cutover"] else "legacy", "tables": {}}

def migration_status():
    return {"state": _status["state"], "tables": dict(_status.get("tables", {})), "error": _status.get("error")}

def _digest_rows(cursor, sql):
    cursor.execute(sql)
    digest = hashlib.sha256()
    count = 0
    while True:
        rows = cursor.fetchmany(500)
        if not rows:
            break
        for row in rows:
            normalized = tuple(bytes(v) if isinstance(v, memoryview) else v for v in row)
            digest.update(repr(normalized).encode("utf-8"))
            digest.update(b"\\n")
            count += 1
    return count, digest.hexdigest()

def migrate(source_url, target_url):
    import psycopg
    if not source_url or not target_url or source_url == target_url:
        raise ValueError("A separate source and destination are required")
    # Advisory lock prevents two deployment workers from copying concurrently.
    with psycopg.connect(target_url, connect_timeout=8) as target:
        with target.cursor() as dst:
            dst.execute("SET LOCAL statement_timeout = '60s'")
            dst.execute("SET LOCAL lock_timeout = '10s'")
            dst.execute("SELECT pg_advisory_xact_lock(%s)", (ML_SCHEMA_LOCK,))
            dst.execute("CREATE TABLE IF NOT EXISTS public.tracker_ml_migration (name TEXT PRIMARY KEY, completed_at TIMESTAMPTZ DEFAULT NOW())")
            dst.execute("ALTER TABLE public.tracker_ml_migration ENABLE ROW LEVEL SECURITY")
            dst.execute("REVOKE ALL ON public.tracker_ml_migration FROM PUBLIC")
            dst.execute("SELECT 1 FROM public.tracker_ml_migration WHERE name = %s", (MARKER,))
            if dst.fetchone():
                return {"already_migrated": True}
            # Never overwrite an existing unverified Aiven data set.
            for table in TABLE_COLUMNS:
                dst.execute(TABLE_DDL[table])
                secure_tracker_table(dst, table)
                dst.execute(f"SELECT count(*) FROM public.{table}")
                if dst.fetchone()[0]:
                    raise RuntimeError("Destination contains data without a migration marker")
            counts = {}
            with psycopg.connect(source_url, connect_timeout=8) as source:
                with source.cursor() as src:
                    src.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
                    src.execute("SET LOCAL statement_timeout = '60s'")
                    for table, columns in TABLE_COLUMNS.items():
                        names = ", ".join(columns)
                        query = f"SELECT {names} FROM public.{table} ORDER BY {columns[0]}"
                        src.execute(query)
                        copied = 0
                        with dst.copy(f"COPY public.{table} ({names}) FROM STDIN") as copy:
                            while True:
                                rows = src.fetchmany(500)
                                if not rows:
                                    break
                                for row in rows:
                                    copy.write_row(tuple(bytes(v) if isinstance(v, memoryview) else v for v in row))
                                copied += len(rows)
                        expected = _digest_rows(src, query)
                        actual = _digest_rows(dst, query)
                        if expected != actual or expected[0] != copied:
                            raise RuntimeError("Migration data verification failed")
                        counts[table] = copied
                        if columns[0] == "id":
                            dst.execute(f"SELECT max(id) FROM public.{table}")
                            max_id = dst.fetchone()[0]
                            dst.execute("SELECT setval(pg_get_serial_sequence(%s, 'id'), %s, %s)",
                                        (f"public.{table}", max_id or 1, max_id is not None))
            dst.execute("CREATE INDEX IF NOT EXISTS idx_bus_positions_bus_time ON public.bus_positions(bus_id, event_time DESC)")
            dst.execute("CREATE INDEX IF NOT EXISTS idx_bus_positions_event_time ON public.bus_positions(event_time)")
            dst.execute("INSERT INTO public.tracker_ml_migration (name) VALUES (%s)", (MARKER,))
        # Context commits all tables and marker together; exceptions roll back.
    return counts

def ensure_migrated():
    global _ready, _last_attempt, _status
    if not CONFIG["cutover"] or _ready:
        return
    with _lock:
        if _ready:
            return
        now = time.monotonic()
        if _last_attempt and now - _last_attempt < 30:
            raise RuntimeError("ML migration not ready; retry after cooldown")
        _last_attempt = now
        _status = {"state": "copying", "tables": {}}
        try:
            counts = migrate(CONFIG["source"], CONFIG["target"])
        except Exception as error:
            _status = {"state": "failed", "tables": {}, "error": type(error).__name__}
            print("ML database migration failed: " + type(error).__name__, flush=True)
            raise RuntimeError("ML storage migration has not completed") from None
        _ready = True
        _status = {"state": "ready", "tables": counts}
        print("ML database migration verified: " + str(counts), flush=True)
