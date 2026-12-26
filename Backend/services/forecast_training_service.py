import io
import logging
from services.payloads import encode_model, decode_model
import json
import statistics
from contextlib import closing
from bisect import bisect_left
from datetime import timezone
import math
import os
import pickle
import random
from itertools import groupby
import threading
import time
from datetime import datetime
from zoneinfo import ZoneInfo

from services.table_security import secure_tracker_table
from services.db_concurrency import schema_lock, retry_contention
from services.database_health import storage_provider

from sklearn.ensemble import RandomForestRegressor

from services.ml_prediction_service import DATABASE_URL, _connect
from services.history_config import (FORECAST_TRAINING_HISTORY_SECONDS, FORECAST_TRAINING_HISTORY_MINUTES,
                                     FORECAST_INPUT_HISTORY_SECONDS, FORECAST_INPUT_HISTORY_MINUTES)

MODEL_KEY = "noida_bus_forecast_3m_v1"
FEATURE_VERSION = 2
LEGACY_FEATURE_VERSION = 1
CONTEXT_WINDOWS_MINUTES = (5, 15, 45, 120, FORECAST_INPUT_HISTORY_MINUTES)
FEATURE_UPGRADE_RETRY_SECONDS = 900
HORIZON_SECONDS = 180
TARGET_TOLERANCE_SECONDS = 30
LOOKBACK_SECONDS = FORECAST_TRAINING_HISTORY_SECONDS
MIN_SAMPLES = 500
MIN_TRAINING_SAMPLES = 300
MIN_VALIDATION_SAMPLES = 100
MIN_HISTORY_SPAN_SECONDS = 20 * 60
MAX_TRAINING_SAMPLES = 6000
MAX_VALIDATION_SAMPLES = 2000
RETRAIN_INTERVAL_SECONDS = max(3600, int(os.getenv("FORECAST_RETRAIN_INTERVAL_SECONDS", "3600")))
NON_PROMOTION_RETRY_SECONDS = max(3600, int(os.getenv("FORECAST_NON_PROMOTION_RETRY_SECONDS", "3600")))
TRAINING_ERROR_RETRY_SECONDS = max(900, int(os.getenv("FORECAST_TRAINING_ERROR_RETRY_SECONDS", "1800")))
MODEL_CACHE_SECONDS = 300
LAG_COUNT = 4

_model_cache = None
_model_cache_checked_at = 0.0
_model_cache_artifact_at = None
_model_cache_lock = threading.Lock()
_training_lock = threading.Lock()
_training_phase = "idle"

def training_progress():
    return {"phase": _training_phase, "running": _training_lock.locked(), "scope": "current_process"}


_schema_lock = threading.Lock()
_postgres_schema_ready = False


def _ensure_schema(connection):
    global _postgres_schema_ready
    if not DATABASE_URL:
        return _initialize_schema(connection)
    with _schema_lock:
        if not _postgres_schema_ready:
            _initialize_schema(connection)
            _postgres_schema_ready = True


def _initialize_schema(connection):
    if DATABASE_URL:
        with connection.cursor() as cursor:
            schema_lock(cursor)
            cursor.execute(
                """
                CREATE TABLE IF NOT EXISTS forecast_model_artifacts (
                    model_key VARCHAR(80) PRIMARY KEY,
                    model_payload BYTEA,
                    model_trained_at DOUBLE PRECISION,
                    training_samples INTEGER NOT NULL DEFAULT 0,
                    validation_samples INTEGER NOT NULL DEFAULT 0,
                    model_mae_km DOUBLE PRECISION,
                    baseline_mae_km DOUBLE PRECISION,
                    last_attempt_at DOUBLE PRECISION,
                    last_attempt_status VARCHAR(50),
                    last_attempt_samples INTEGER,
                    last_attempt_model_mae_km DOUBLE PRECISION,
                    last_attempt_baseline_mae_km DOUBLE PRECISION
                )
                """
            )
            cursor.execute("ALTER TABLE forecast_model_artifacts ADD COLUMN IF NOT EXISTS last_evaluation_json TEXT")
            cursor.execute("ALTER TABLE forecast_model_artifacts ADD COLUMN IF NOT EXISTS model_evaluation_json TEXT")
            secure_tracker_table(cursor, "forecast_model_artifacts")
    else:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS forecast_model_artifacts (
                model_key TEXT PRIMARY KEY,
                model_payload BLOB,
                model_trained_at REAL,
                training_samples INTEGER NOT NULL DEFAULT 0,
                validation_samples INTEGER NOT NULL DEFAULT 0,
                model_mae_km REAL,
                baseline_mae_km REAL,
                last_attempt_at REAL,
                last_attempt_status TEXT,
                last_attempt_samples INTEGER,
                last_attempt_model_mae_km REAL,
                last_attempt_baseline_mae_km REAL
            )
            """
        )
        columns = {row[1] for row in connection.execute("PRAGMA table_info(forecast_model_artifacts)")}
        for name in ("last_evaluation_json", "model_evaluation_json"):
            if name not in columns:
                connection.execute(f"ALTER TABLE forecast_model_artifacts ADD COLUMN {name} TEXT")
    connection.commit()


@retry_contention
def _read_artifact(include_payload=True):
    # Status/eligibility reads need only existence, never the serialized forest.
    payload_column = 'model_payload' if include_payload else 'CASE WHEN model_payload IS NOT NULL THEN 1 ELSE NULL END'
    connection = _connect()
    try:
        _ensure_schema(connection)
        if DATABASE_URL:
            with connection.cursor() as cursor:
                cursor.execute(
                    f"""
                    SELECT {payload_column}, model_trained_at, training_samples,
                           validation_samples, model_mae_km, baseline_mae_km,
                           last_attempt_at, last_attempt_status, last_attempt_samples,
                           last_attempt_model_mae_km, last_attempt_baseline_mae_km, last_evaluation_json, model_evaluation_json
                    FROM forecast_model_artifacts
                    WHERE model_key = %s
                    """,
                    (MODEL_KEY,),
                )
                row = cursor.fetchone()
        else:
            row = connection.execute(
                f"""
                SELECT {payload_column}, model_trained_at, training_samples,
                       validation_samples, model_mae_km, baseline_mae_km,
                       last_attempt_at, last_attempt_status, last_attempt_samples,
                       last_attempt_model_mae_km, last_attempt_baseline_mae_km, last_evaluation_json, model_evaluation_json
                FROM forecast_model_artifacts
                WHERE model_key = ?
                """,
                (MODEL_KEY,),
            ).fetchone()
    finally:
        connection.close()

    if not row:
        return None

    return {
        "model_payload": row[0],
        "model_trained_at": row[1],
        "training_samples": int(row[2] or 0),
        "validation_samples": int(row[3] or 0),
        "model_mae_km": row[4],
        "baseline_mae_km": row[5],
        "last_attempt_at": row[6],
        "last_attempt_status": row[7],
        "last_attempt_samples": row[8],
        "last_attempt_model_mae_km": row[9],
        "last_attempt_baseline_mae_km": row[10],
        "last_evaluation": json.loads(row[11]) if row[11] else None,
        "model_evaluation": json.loads(row[12]) if row[12] else None,
    }


def forecast_model_status():
    try:
        artifact = _read_artifact(include_payload=False)
    except Exception as error:
        return {
            "status": "storage_unavailable",
            "active": False,
            "error": type(error).__name__,
            "minimum_samples": MIN_SAMPLES,
            "training_history_minutes": FORECAST_TRAINING_HISTORY_MINUTES,
        }

    if not artifact:
        return {
            "status": "collecting_data",
            "active": False,
            "model_type": "RandomForestRegressor",
            "horizon_minutes": HORIZON_SECONDS // 60,
            "minimum_samples": MIN_SAMPLES,
            "training_history_minutes": FORECAST_TRAINING_HISTORY_MINUTES,
        }

    active = artifact["model_payload"] is not None
    model_mae = artifact["model_mae_km"]
    baseline_mae = artifact["baseline_mae_km"]
    improvement = None
    if model_mae is not None and baseline_mae is not None and baseline_mae > 0:
        improvement = round((baseline_mae - model_mae) / baseline_mae * 100, 2)

    return {
        "status": "active" if active else (artifact["last_attempt_status"] or "collecting_data"),
        "active": active,
        "model_type": "RandomForestRegressor",
        "horizon_minutes": HORIZON_SECONDS // 60,
        "model_version": (artifact["model_evaluation"] or {}).get("feature_version", LEGACY_FEATURE_VERSION) if active else None,
        "target_model_version": FEATURE_VERSION,
        "forecast_input_history_minutes": FORECAST_INPUT_HISTORY_MINUTES,
        "storage_provider": storage_provider(DATABASE_URL),
        "last_evaluation": artifact["last_evaluation"],
        "model_evaluation": artifact["model_evaluation"],
        "active_model_training_history_minutes": (artifact["model_evaluation"] or {}).get("training_history_minutes"),
        "trained_at": artifact["model_trained_at"],
        "training_samples": artifact["training_samples"],
        "validation_samples": artifact["validation_samples"],
        "model_mae_km": model_mae,
        "baseline_mae_km": baseline_mae,
        "improvement_percent": improvement,
        "last_attempt_at": artifact["last_attempt_at"],
        "last_attempt_status": artifact["last_attempt_status"],
        "last_attempt_samples": artifact["last_attempt_samples"],
        "last_attempt_model_mae_km": artifact["last_attempt_model_mae_km"],
        "last_attempt_baseline_mae_km": artifact["last_attempt_baseline_mae_km"],
        "minimum_samples": MIN_SAMPLES,
        "training_history_minutes": FORECAST_TRAINING_HISTORY_MINUTES,
    }


def _clean_history(points):
    cleaned = []
    for point in sorted(points, key=lambda item: float(item.get("time", 0.0))):
        try:
            timestamp = float(point["time"])
            latitude = float(point["latitude"])
            longitude = float(point["longitude"])
            speed = float(point.get("speed") or 0.0)
        except (TypeError, ValueError, KeyError):
            continue

        if not all(math.isfinite(value) for value in (timestamp, latitude, longitude, speed)):
            continue
        if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
            continue

        cleaned_point = {
            "time": timestamp,
            "latitude": latitude,
            "longitude": longitude,
            "speed": max(0.0, min(120.0, speed)),
        }
        if cleaned and timestamp == cleaned[-1]["time"]:
            cleaned[-1] = cleaned_point
        elif not cleaned or timestamp > cleaned[-1]["time"]:
            cleaned.append(cleaned_point)
    return cleaned


def _local_displacement(current, previous):
    latitude = float(current["latitude"])
    north_m = (latitude - float(previous["latitude"])) * 111320.0
    east_m = (
        (float(current["longitude"]) - float(previous["longitude"]))
        * 111320.0
        * math.cos(math.radians(latitude))
    )
    return north_m, east_m


def _context_prefix(history):
    """Causal prefix sums: each row contains only information through that fix."""
    times = [p["time"] for p in history]
    # speed sum, stationary count, valid observed seconds, path metres, north, east
    prefix = [[0.0] * 6]
    for i, p in enumerate(history):
        dt = distance = north = east = 0.0
        if i:
            elapsed = p["time"] - history[i-1]["time"]
            n, e = _local_displacement(p, history[i-1])
            length = math.hypot(n, e)
            # Never bridge long GPS outages or implausible jumps.
            if 0 < elapsed <= 180 and length <= 120 * elapsed / 3.6 + 50:
                dt, distance, north, east = elapsed, length, n, e
        values = [p["speed"], float(p["speed"] < 3), dt, distance, north, east]
        prefix.append([a+b for a,b in zip(prefix[-1], values)])
    return times, prefix


def _long_context_features(history, index, context=None):
    times, prefix = context if context is not None else _context_prefix(history)
    now = times[index]
    result = []
    for minutes in CONTEXT_WINDOWS_MINUTES:
        start = bisect_left(times, now-minutes*60, 0, index+1)
        count = index-start+1
        # Point stats include the first in-window point; transition stats don't
        # include the incoming segment from before the window boundary.
        speed, stopped = [prefix[index+1][j]-prefix[start][j] for j in (0,1)]
        covered, path, north, east = [prefix[index+1][j]-prefix[start+1][j] for j in (2,3,4,5)]
        result.extend([min(1.0, max(0.0, covered/(minutes*60))),
                       min(1.0, count/(minutes+1)),
                       speed/count, stopped/count,
                       max(0.0,path)/1000, north/1000, east/1000])
    return result


def _feature_vector(history, index, feature_version=FEATURE_VERSION, context=None):
    current = history[index]
    features = [
        float(current["latitude"]),
        float(current["longitude"]),
        max(0.0, min(120.0, float(current.get("speed") or 0.0))),
    ]

    for offset in range(1, LAG_COUNT + 1):
        previous_index = index - offset
        if previous_index < 0:
            features.extend([0.0, 0.0, 0.0, 0.0])
            continue

        previous = history[previous_index]
        elapsed = float(current["time"]) - float(previous["time"])
        if elapsed <= 0 or elapsed > 300:
            features.extend([0.0, 0.0, 0.0, 0.0])
            continue

        north_m, east_m = _local_displacement(current, previous)
        features.extend([
            max(-5000.0, min(5000.0, north_m)),
            max(-5000.0, min(5000.0, east_m)),
            min(5.0, elapsed / 60.0),
            max(0.0, min(120.0, float(previous.get("speed") or 0.0))),
        ])

    local_time = datetime.fromtimestamp(float(current["time"]), ZoneInfo("Asia/Kolkata"))
    day_angle = 2 * math.pi * (
        local_time.hour * 3600 + local_time.minute * 60 + local_time.second
    ) / 86400
    week_angle = 2 * math.pi * local_time.weekday() / 7
    features.extend([
        math.sin(day_angle),
        math.cos(day_angle),
        math.sin(week_angle),
        math.cos(week_angle),
    ])
    if feature_version == FEATURE_VERSION:
        features.extend(_long_context_features(history,index,context))
    elif feature_version != LEGACY_FEATURE_VERSION:
        raise ValueError('Unsupported forecast feature version')
    return features


def _future_index(history, index):
    target_time = float(history[index]["time"]) + HORIZON_SECONDS
    earliest = target_time - TARGET_TOLERANCE_SECONDS
    latest = target_time + TARGET_TOLERANCE_SECONDS
    candidates = []

    for future_index in range(index + 1, len(history)):
        future_time = float(history[future_index]["time"])
        if future_time > latest:
            break
        if earliest <= future_time <= latest:
            candidates.append(future_index)

    if not candidates:
        return None
    return min(candidates, key=lambda item: abs(float(history[item]["time"]) - target_time))


def _linear_baseline(history, index):
    if index <= 0:
        return [0.0, 0.0]

    current = history[index]
    previous = history[index - 1]
    elapsed = float(current["time"]) - float(previous["time"])
    if elapsed < 15 or elapsed > 300:
        return [0.0, 0.0]

    north_m, east_m = _local_displacement(current, previous)
    north_m *= HORIZON_SECONDS / elapsed
    east_m *= HORIZON_SECONDS / elapsed

    speed_kmh = max(
        float(current.get("speed") or 0.0),
        float(previous.get("speed") or 0.0),
    )
    max_distance_m = max(350.0, min(120.0, speed_kmh) * 50.0 * 1.6 + 200.0)
    distance_m = math.hypot(north_m, east_m)
    if distance_m > max_distance_m and distance_m > 0:
        scale = max_distance_m / distance_m
        north_m *= scale
        east_m *= scale
    return [north_m, east_m]


def build_training_samples(histories, origin_start=None, origin_end=None):
    samples = []
    for bus_id, raw_points in histories.items():
        history = _clean_history(raw_points)
        if len(history) < LAG_COUNT + 2:
            continue

        context = _context_prefix(history)
        for index in range(LAG_COUNT, len(history) - 1):
            origin = history[index]["time"]
            if (origin_start is not None and origin < origin_start) or (origin_end is not None and origin > origin_end):
                continue
            future_index = _future_index(history, index)
            if future_index is None:
                continue

            target_north, target_east = _local_displacement(history[future_index], history[index])
            if not all(math.isfinite(value) for value in (target_north, target_east)):
                continue
            if math.hypot(target_north, target_east) > 6000:
                continue

            samples.append({
                "time": float(history[future_index]["time"]),
                "origin_time": float(history[index]["time"]),
                "bus_id": str(bus_id),
                "features": _feature_vector(history, index, context=context),
                "target": [target_north, target_east],
                "baseline": _linear_baseline(history, index),
            })

    samples.sort(key=lambda item: item["time"])
    return samples


def _iter_training_histories(connection, start, end):
    """Stream one bus at a time; never hydrate the archive into live RAM."""
    marker = "%s" if DATABASE_URL else "?"
    sql = ("SELECT bus_id,event_time,latitude,longitude,speed FROM bus_positions "
           f"WHERE event_time >= {marker} AND event_time <= {marker} "
           "ORDER BY bus_id,event_time,id")
    # A server-side cursor avoids buffering the entire PostgreSQL archive.
    cursor = connection.cursor(name="forecast_training_rows") if DATABASE_URL else connection.cursor()
    with closing(cursor):
        if DATABASE_URL:
            cursor.itersize = 1000
        cursor.execute(sql, (start,end))
        for bus_id, rows in groupby(cursor, key=lambda row: row[0]):
            points = [{"time":float(row[1]),"latitude":float(row[2]),"longitude":float(row[3]),"speed":float(row[4] or 0)} for row in rows]
            if bus_id:
                yield str(bus_id).strip().upper(), _clean_history(points)


def _reservoir_add(pool, item, count, limit, rng):
    if len(pool) < limit:
        pool.append(item)
    else:
        slot = rng.randrange(count)
        if slot < limit:
            pool[slot] = item


@retry_contention
def _load_training_samples():
    """Use 24h of origins + 4h warmup, with bounded memory and time holdout.

    Determine the split from actually available GPS timestamps so new
    deployments can train before the entire archive has accumulated.
    """
    connection = _connect()
    try:
        now = time.time()
        start = now - LOOKBACK_SECONDS
        marker = "%s" if DATABASE_URL else "?"
        with closing(connection.cursor()) as cur:
            if DATABASE_URL:
                cur.execute("SET LOCAL statement_timeout = '60s'")
            cur.execute(f"SELECT MIN(event_time), MAX(event_time) FROM bus_positions WHERE event_time >= {marker} AND event_time <= {marker}", (start,now))
            oldest,newest = cur.fetchone()
        if oldest is None or newest is None or newest <= oldest:
            return [], [], 0, 0.0, now
        # Fixed chronological split, no target crossing the holdout boundary.
        cutoff = float(oldest) + .8 * (float(newest)-float(oldest))
        train, validation = [], []
        n_train = n_validation = total = 0
        span = 0.0
        rng = random.Random(42)
        for bus_id, history in _iter_training_histories(connection, start-FORECAST_INPUT_HISTORY_SECONDS, now):
            in_window = [p for p in history if p["time"] >= start]
            if len(in_window)>1:
                span=max(span,in_window[-1]["time"]-in_window[0]["time"])
            for sample in build_training_samples({bus_id:history},origin_start=start,origin_end=now-HORIZON_SECONDS):
                total+=1
                if sample["time"] < cutoff:
                    n_train+=1
                    _reservoir_add(train,sample,n_train,MAX_TRAINING_SAMPLES,rng)
                elif sample["origin_time"] >= cutoff:
                    n_validation+=1
                    _reservoir_add(validation,sample,n_validation,MAX_VALIDATION_SAMPLES,rng)
        train.sort(key=lambda s:s["time"])
        validation.sort(key=lambda s:s["time"])
        return train,validation,total,span,cutoff
    finally:
        connection.close()


def _even_sample(items, maximum):
    if len(items) <= maximum:
        return items
    step = (len(items) - 1) / (maximum - 1)
    return [items[round(index * step)] for index in range(maximum)]


def evaluation_metrics(predictions, validation, training, cutoff, provider, evaluated_at=None):
    """Observed held-out position errors, not ETA accuracy or all-day evidence."""
    errors = [math.hypot(float(p[0])-s["target"][0], float(p[1])-s["target"][1])/1000 for p,s in zip(predictions, validation)]
    baseline = [math.hypot(s["baseline"][0]-s["target"][0], s["baseline"][1]-s["target"][1])/1000 for s in validation]
    if len(errors) != len(validation) or not errors:
        raise ValueError("Missing validation predictions")
    stamp = lambda t: datetime.fromtimestamp(t, timezone.utc).isoformat()
    return {"evaluated_at": stamp(time.time() if evaluated_at is None else evaluated_at), "provider": provider,
            "scope": "single_rolling_window_not_all_day", "training_samples": len(training), "validation_samples": len(validation),
            "training_start": stamp(min(s["origin_time"] for s in training)), "training_end": stamp(max(s["time"] for s in training)),
            "cutoff": stamp(cutoff), "validation_start": stamp(min(s["origin_time"] for s in validation)),
            "validation_end": stamp(max(s["time"] for s in validation)),
            "validation_span_minutes": round((max(s["time"] for s in validation)-min(s["origin_time"] for s in validation))/60,2),
            "validation_bus_count": len({s["bus_id"] for s in validation}),
            "model_mean_km": round(statistics.mean(errors),4), "baseline_mean_km": round(statistics.mean(baseline),4),
            "model_median_km": round(statistics.median(errors),4), "baseline_median_km": round(statistics.median(baseline),4),
            "improvement_percent": round((1-statistics.mean(errors)/statistics.mean(baseline))*100,2) if statistics.mean(baseline)>0 else None}


def _mean_error_m(predictions, samples, key):
    errors = [
        math.hypot(float(prediction[0]) - sample[key][0], float(prediction[1]) - sample[key][1])
        for prediction, sample in zip(predictions, samples)
    ]
    return sum(errors) / len(errors) if errors else None


@retry_contention
def _write_attempt(status, sample_count, training_count=0, validation_count=0, model_mae_km=None, baseline_mae_km=None, payload=None, evaluation=None):
    now = time.time()
    connection = _connect()
    try:
        _ensure_schema(connection)
        values = (
            MODEL_KEY, payload, now if payload is not None else None, int(training_count),
            int(validation_count), model_mae_km, baseline_mae_km, now, status,
            int(sample_count), model_mae_km, baseline_mae_km,
        )
        if DATABASE_URL:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    INSERT INTO forecast_model_artifacts
                    (model_key, model_payload, model_trained_at, training_samples, validation_samples,
                     model_mae_km, baseline_mae_km, last_attempt_at, last_attempt_status,
                     last_attempt_samples, last_attempt_model_mae_km, last_attempt_baseline_mae_km)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (model_key) DO UPDATE SET
                      model_payload = COALESCE(EXCLUDED.model_payload, forecast_model_artifacts.model_payload),
                      model_trained_at = COALESCE(EXCLUDED.model_trained_at, forecast_model_artifacts.model_trained_at),
                      training_samples = CASE WHEN EXCLUDED.model_payload IS NOT NULL THEN EXCLUDED.training_samples ELSE forecast_model_artifacts.training_samples END,
                      validation_samples = CASE WHEN EXCLUDED.model_payload IS NOT NULL THEN EXCLUDED.validation_samples ELSE forecast_model_artifacts.validation_samples END,
                      model_mae_km = CASE WHEN EXCLUDED.model_payload IS NOT NULL THEN EXCLUDED.model_mae_km ELSE forecast_model_artifacts.model_mae_km END,
                      baseline_mae_km = CASE WHEN EXCLUDED.model_payload IS NOT NULL THEN EXCLUDED.baseline_mae_km ELSE forecast_model_artifacts.baseline_mae_km END,
                      last_attempt_at = EXCLUDED.last_attempt_at,
                      last_attempt_status = EXCLUDED.last_attempt_status,
                      last_attempt_samples = EXCLUDED.last_attempt_samples,
                      last_attempt_model_mae_km = EXCLUDED.last_attempt_model_mae_km,
                      last_attempt_baseline_mae_km = EXCLUDED.last_attempt_baseline_mae_km
                    """,
                    values,
                )
        else:
            connection.execute(
                """
                INSERT INTO forecast_model_artifacts
                (model_key, model_payload, model_trained_at, training_samples, validation_samples,
                 model_mae_km, baseline_mae_km, last_attempt_at, last_attempt_status,
                 last_attempt_samples, last_attempt_model_mae_km, last_attempt_baseline_mae_km)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(model_key) DO UPDATE SET
                  model_payload = COALESCE(excluded.model_payload, forecast_model_artifacts.model_payload),
                  model_trained_at = COALESCE(excluded.model_trained_at, forecast_model_artifacts.model_trained_at),
                  training_samples = CASE WHEN excluded.model_payload IS NOT NULL THEN excluded.training_samples ELSE forecast_model_artifacts.training_samples END,
                  validation_samples = CASE WHEN excluded.model_payload IS NOT NULL THEN excluded.validation_samples ELSE forecast_model_artifacts.validation_samples END,
                  model_mae_km = CASE WHEN excluded.model_payload IS NOT NULL THEN excluded.model_mae_km ELSE forecast_model_artifacts.model_mae_km END,
                  baseline_mae_km = CASE WHEN excluded.model_payload IS NOT NULL THEN excluded.baseline_mae_km ELSE forecast_model_artifacts.baseline_mae_km END,
                  last_attempt_at = excluded.last_attempt_at,
                  last_attempt_status = excluded.last_attempt_status,
                  last_attempt_samples = excluded.last_attempt_samples,
                  last_attempt_model_mae_km = excluded.last_attempt_model_mae_km,
                  last_attempt_baseline_mae_km = excluded.last_attempt_baseline_mae_km
                """,
                values,
            )
        if evaluation is not None:
            encoded = json.dumps(evaluation, allow_nan=False)
            marker = "%s" if DATABASE_URL else "?"
            with closing(connection.cursor()) as cursor:
                cursor.execute(f"UPDATE forecast_model_artifacts SET last_evaluation_json={marker} WHERE model_key={marker}", (encoded, MODEL_KEY))
                if payload is not None:
                    cursor.execute(f"UPDATE forecast_model_artifacts SET model_evaluation_json={marker} WHERE model_key={marker}", (encoded, MODEL_KEY))
        connection.commit()
    finally:
        connection.close()


def feature_upgrade_due(status, now=None):
    now = time.time() if now is None else now
    return (status.get("active") and status.get("model_version") != FEATURE_VERSION
            and now - float(status.get("last_attempt_at") or 0) >= FEATURE_UPGRADE_RETRY_SECONDS)


def train_forecast_model(force=False):
    global _training_phase
    if not _training_lock.acquire(blocking=False):
        return {"status": "training_in_progress", "active": False}

    try:
        _training_phase = "checking_artifact"
        artifact = _read_artifact(include_payload=False)
        now = time.time()
        if not force and artifact:
            last_attempt_at = float(artifact["last_attempt_at"] or 0.0)
            last_attempt_status = artifact["last_attempt_status"]
            elapsed_since_attempt = now - last_attempt_at

            if (
                last_attempt_status == "not_promoted_baseline_better"
                and elapsed_since_attempt < NON_PROMOTION_RETRY_SECONDS
            ):
                return {
                    "status": "skipped_recently_evaluated",
                    "active": artifact["model_payload"] is not None,
                    "last_attempt_status": last_attempt_status,
                }

            if (
                last_attempt_status == "training_error"
                and elapsed_since_attempt < TRAINING_ERROR_RETRY_SECONDS
            ):
                return {
                    "status": "skipped_recent_training_error",
                    "active": artifact["model_payload"] is not None,
                    "last_attempt_status": last_attempt_status,
                }

            if artifact["model_payload"] is not None:
                trained_at = float(artifact["model_trained_at"] or 0.0)
                active_version = (artifact.get("model_evaluation") or {}).get("feature_version", LEGACY_FEATURE_VERSION)
                if active_version == FEATURE_VERSION and now - trained_at < RETRAIN_INTERVAL_SECONDS:
                    return {"status": "skipped_recently_trained", "active": True, "trained_at": trained_at}

        _training_phase = "loading_history"
        training_samples, validation_samples, sample_count, span, cutoff = _load_training_samples()
        _training_phase = "building_samples"

        if sample_count < MIN_SAMPLES or span < MIN_HISTORY_SPAN_SECONDS:
            _write_attempt("collecting_data", sample_count)
            return {
                "status": "collecting_data",
                "active": bool(artifact and artifact["model_payload"] is not None),
                "samples": sample_count,
                "minimum_samples": MIN_SAMPLES,
                "history_span_minutes": round(span / 60.0, 1),
                "minimum_history_minutes": MIN_HISTORY_SPAN_SECONDS // 60,
            }

        if len(training_samples) < MIN_TRAINING_SAMPLES or len(validation_samples) < MIN_VALIDATION_SAMPLES:
            _write_attempt("collecting_data", sample_count, len(training_samples), len(validation_samples))
            return {
                "status": "collecting_data",
                "active": bool(artifact and artifact["model_payload"] is not None),
                "samples": sample_count,
                "training_samples": len(training_samples),
                "validation_samples": len(validation_samples),
            }

        model = RandomForestRegressor(
            n_estimators=60,
            max_depth=16,
            min_samples_leaf=4,
            max_features=0.9,
            random_state=42,
            n_jobs=1,
        )
        _training_phase = "training_model"
        model.fit(
            [sample["features"] for sample in training_samples],
            [sample["target"] for sample in training_samples],
        )

        _training_phase = "validating_model"
        predictions = model.predict([sample["features"] for sample in validation_samples])
        model_error = _mean_error_m(predictions, validation_samples, "target")
        baseline_error = _mean_error_m(
            [sample["baseline"] for sample in validation_samples],
            validation_samples,
            "target",
        )
        model_mae_km = round(model_error / 1000.0, 4)
        baseline_mae_km = round(baseline_error / 1000.0, 4)

        evaluation = evaluation_metrics(predictions, validation_samples, training_samples, cutoff, storage_provider(DATABASE_URL))
        evaluation["feature_version"] = FEATURE_VERSION
        evaluation["forecast_input_history_minutes"] = FORECAST_INPUT_HISTORY_MINUTES
        evaluation["training_history_minutes"] = FORECAST_TRAINING_HISTORY_MINUTES
        evaluation["target_tolerance_seconds"] = TARGET_TOLERANCE_SECONDS
        evaluation["training_sampling"] = "bounded_seeded_reservoir_chronological"
        evaluation["observed_history_span_minutes"] = round(span / 60.0, 1)
        evaluation["promoted"] = baseline_error > 0 and model_error <= baseline_error * 0.97
        if not evaluation["promoted"]:
            _write_attempt(
                "not_promoted_baseline_better", sample_count, len(training_samples),
                len(validation_samples), model_mae_km, baseline_mae_km, evaluation=evaluation,
            )
            return {
                "status": "not_promoted_baseline_better",
                "active": bool(artifact and artifact["model_payload"] is not None),
                "samples": sample_count,
                "training_samples": len(training_samples),
                "validation_samples": len(validation_samples),
                "model_mae_km": model_mae_km,
                "baseline_mae_km": baseline_mae_km,
                "required_improvement_percent": 3.0,
                "evaluation": evaluation,
            }

        bundle = {
            "model": model,
            "feature_version": FEATURE_VERSION,
            "training_history_minutes": FORECAST_TRAINING_HISTORY_MINUTES,
            "trained_at": time.time(),
            "training_samples": len(training_samples),
            "validation_samples": len(validation_samples),
            "model_mae_km": model_mae_km,
            "baseline_mae_km": baseline_mae_km,
        }
        _training_phase = "saving_model"
        buffer = io.BytesIO()
        pickle.dump(bundle, buffer, protocol=pickle.HIGHEST_PROTOCOL)
        payload = encode_model(buffer.getvalue())
        logging.getLogger("uvicorn.error").info(json.dumps({
            "event": "model_upload", "raw_bytes": buffer.tell(), "stored_bytes": len(payload)
        }))
        _write_attempt(
            "promoted", sample_count, len(training_samples), len(validation_samples),
            model_mae_km, baseline_mae_km, payload, evaluation=evaluation,
        )

        global _model_cache, _model_cache_checked_at, _model_cache_artifact_at
        with _model_cache_lock:
            _model_cache = bundle
            _model_cache_artifact_at = None
            _model_cache_checked_at = time.monotonic()

        return {
            "status": "promoted",
            "active": True,
            "samples": sample_count,
            "training_samples": len(training_samples),
            "validation_samples": len(validation_samples),
            "model_mae_km": model_mae_km,
            "baseline_mae_km": baseline_mae_km,
            "improvement_percent": round((baseline_mae_km - model_mae_km) / baseline_mae_km * 100, 2) if baseline_mae_km > 0 else None,
            "trained_at": bundle["trained_at"],
            "evaluation": evaluation,
            "horizon_minutes": HORIZON_SECONDS // 60,
        }
    except Exception as error:
        try:
            _write_attempt("training_error", 0)
        except Exception:
            pass
        return {"status": "training_error", "active": False, "error": type(error).__name__}
    finally:
        _training_phase = "idle"
        _training_lock.release()


def _load_model():
    global _model_cache, _model_cache_checked_at, _model_cache_artifact_at
    now = time.monotonic()
    with _model_cache_lock:
        if now - _model_cache_checked_at < MODEL_CACHE_SECONDS:
            return _model_cache
        try:
            metadata = _read_artifact(include_payload=False)
            if not metadata or metadata["model_payload"] is None:
                _model_cache = None
                _model_cache_artifact_at = None
            elif _model_cache is None or _model_cache_artifact_at is None or metadata["model_trained_at"] != _model_cache_artifact_at:
                artifact = _read_artifact()
                if artifact and artifact["model_payload"] is not None:
                    bundle = pickle.loads(decode_model(bytes(artifact["model_payload"])))
                    if bundle.get("feature_version") in (LEGACY_FEATURE_VERSION, FEATURE_VERSION):
                        _model_cache = bundle
                        _model_cache_artifact_at = artifact["model_trained_at"]
                    else:
                        _model_cache = None
                        _model_cache_artifact_at = None
                else:
                    _model_cache = None
                    _model_cache_artifact_at = None
        except Exception:
            # Preserve the existing behavior on artifact read errors.
            _model_cache = None
            _model_cache_artifact_at = None
        _model_cache_checked_at = now
        return _model_cache


def _prepare_forecast(history, bundle):
    cleaned = _clean_history(history or [])
    if len(cleaned) < LAG_COUNT + 1:
        return None
    version = bundle.get("feature_version", LEGACY_FEATURE_VERSION)
    cutoff = cleaned[-1]["time"] - FORECAST_INPUT_HISTORY_SECONDS
    cleaned = [p for p in cleaned if p["time"] >= cutoff]
    if len(cleaned) < LAG_COUNT + 1 or cleaned[-1]["time"] - cleaned[-2]["time"] > 180:
        return None
    if version == LEGACY_FEATURE_VERSION:
        cleaned = [p for p in cleaned if p["time"] >= cleaned[-1]["time"]-2700]
        if len(cleaned) < LAG_COUNT + 1:
            return None
    return cleaned, version, _feature_vector(cleaned, len(cleaned) - 1, feature_version=version)


def _format_forecast(prepared, prediction, bundle, packet_heading):
    cleaned, version, _ = prepared
    try:
        north_m, east_m = [float(value) for value in prediction]
        current = cleaned[-1]
        latitude = current["latitude"]
        longitude = current["longitude"]
        speed_kmh = max(0.0, min(120.0, current["speed"]))
        max_distance_m = max(350.0, speed_kmh * 50.0 * 1.6 + 200.0)
        distance_m = math.hypot(north_m, east_m)
        if packet_heading is not None and distance_m >= 100:
            forecast_heading = math.degrees(math.atan2(east_m, north_m))
            difference = abs((forecast_heading - packet_heading + 180) % 360 - 180)
            if difference > 120:
                return None
        if distance_m > max_distance_m and distance_m > 0:
            scale = max_distance_m / distance_m
            north_m *= scale
            east_m *= scale

        predicted_latitude = latitude + north_m / 111320.0
        longitude_scale = 111320.0 * max(0.15, math.cos(math.radians(latitude)))
        predicted_longitude = longitude + east_m / longitude_scale
        if not (27.70 <= predicted_latitude <= 29.20 and 76.70 <= predicted_longitude <= 78.10):
            return None

        return {
            "latitude": round(predicted_latitude, 6),
            "longitude": round(predicted_longitude, 6),
            "model_type": "RandomForestRegressor",
            "horizon_minutes": HORIZON_SECONDS // 60,
            "model_mae_km": bundle.get("model_mae_km"),
            "baseline_mae_km": bundle.get("baseline_mae_km"),
            "trained_at": bundle.get("trained_at"),
            "model_version": version,
            "context_enabled": version == FEATURE_VERSION,
            "input_window_minutes": FORECAST_INPUT_HISTORY_MINUTES if version == FEATURE_VERSION else 45,
            "observed_history_span_minutes": round((cleaned[-1]["time"]-cleaned[0]["time"])/60,1),
            "observed_history_points": len(cleaned),
            "origin_fix_time": current["time"],
            "origin_latitude": latitude,
            "origin_longitude": longitude,
            "target_fix_time": current["time"] + HORIZON_SECONDS,
        }
    except Exception:
        return None


def predict_three_minute(history, packet_heading=None, cached_only=False):
    bundle = _model_cache if cached_only else _load_model()
    if not bundle:
        return None
    try:
        prepared = _prepare_forecast(history, bundle)
        if prepared is None:
            return None
        prediction = bundle["model"].predict([prepared[2]])[0]
        return _format_forecast(prepared, prediction, bundle, packet_heading)
    except Exception:
        return None


def _forecast_input_for_fix(bus, history, now=None):
    """Validate genuine GPS origin before preparing model inputs."""
    from services.gps_timestamp import parse_gps_timestamp
    now = time.time() if now is None else now
    fix = parse_gps_timestamp(bus.get("gps_fix_time") or bus.get("source_timestamp") or bus.get("timestamp"), now)
    if (fix is None or not 0 <= now-fix <= 120 or bus.get("speed_valid") is False
        or bus.get("is_stale") or bus.get("data_stale") or bus.get("snapshot_stale")
        or bus.get("vehicle_status") == "no_signal"):
        return None
    points = _clean_history([p for p in history if p["time"] <= fix])
    if len(points) < LAG_COUNT+1:
        return None
    last, previous = points[-1], points[-2]
    try:
        if (last["time"] != fix or abs(last["latitude"]-float(bus["latitude"])) > 1e-7
            or abs(last["longitude"]-float(bus["longitude"])) > 1e-7
            or abs(last["speed"]-float(bus["speed"])) > 1e-6):
            return None
    except (ValueError, TypeError, KeyError):
        return None
    dt = fix-previous["time"]
    if not 0 < dt <= 180 or math.hypot(*_local_displacement(last,previous)) > 120*dt/3.6+50:
        return None
    heading=bus.get("gps_heading")
    if heading is None:
        heading=bus.get("heading")
    return points, heading


def forecast_for_fix(bus, history, now=None):
    """Publish only a forecast anchored to this exact genuine GPS packet."""
    inputs = _forecast_input_for_fix(bus, history, now)
    if inputs is None:
        return None
    points, heading = inputs
    return predict_three_minute(points, packet_heading=heading, cached_only=True)


def forecasts_for_fixes(buses, histories, now=None):
    """One cached-model inference per GPS snapshot, not one per bus or user."""
    bundle = _model_cache
    if not bundle:
        return {}
    now = time.time() if now is None else now
    ready = []
    for bus in buses:
        try:
            bus_id = bus["bus_id"]
            inputs = _forecast_input_for_fix(bus, histories.get(bus_id, []), now)
            if inputs is None:
                continue
            points, heading = inputs
            prepared = _prepare_forecast(points, bundle)
            if prepared is not None:
                ready.append((bus_id, prepared, heading))
        except Exception:
            continue
    if not ready:
        return {}
    try:
        predictions = bundle["model"].predict([prepared[2] for _, prepared, _ in ready])
        if len(predictions) != len(ready):
            return {}
    except Exception:
        return {}
    return {bus_id: _format_forecast(prepared, prediction, bundle, heading)
            for (bus_id, prepared, heading), prediction in zip(ready, predictions)}


def forecast_matches_fix(forecast, bus, fix_time):
    if not isinstance(forecast,dict) or fix_time is None:
        return False
    try:
        return (forecast["origin_fix_time"] == fix_time
                and abs(forecast["origin_latitude"]-float(bus["latitude"])) <= 1e-7
                and abs(forecast["origin_longitude"]-float(bus["longitude"])) <= 1e-7)
    except (KeyError,TypeError,ValueError):
        return False
