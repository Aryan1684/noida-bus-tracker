import math
import os
import sqlite3
import threading
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from services.table_security import secure_tracker_table
from services.db_concurrency import (schema_lock, writer_lock, retry_contention,
    VALIDATION_LOG_LOCK, INGESTION_LOG_LOCK, GPS_WRITE_LOCK)
from services.history_config import GPS_HISTORY_SECONDS, GPS_ARCHIVE_SECONDS
from services.gps_timestamp import parse_gps_timestamp

from sklearn.ensemble import IsolationForest
from sklearn.linear_model import Ridge

from utils.distance import calculate_distance

from services.database_config import CONFIG
from services.ml_database_migration import ensure_migrated

DATABASE_URL = CONFIG["ml"]
ALLOW_SQLITE_DEV = os.getenv("ALLOW_SQLITE_DEV", "").strip().lower() in {"1", "true", "yes"}
SQLITE_PATH = os.getenv("PREDICTION_DB_PATH", "/tmp/noidabus_prediction_history.sqlite3")
MAX_HISTORY = 10
MODEL_HISTORY = 10
MAX_VALIDATION_LOG_ROWS = 1000
MAX_INGESTION_LOG_ROWS = 300
MIN_MODEL_POINTS = 3
_initialized = False
_schema_lock = threading.Lock()


def _connect():
    global _initialized

    if not DATABASE_URL and not ALLOW_SQLITE_DEV:
        raise RuntimeError(
            "DATABASE_URL is required. Set ALLOW_SQLITE_DEV=1 only for explicit local SQLite development."
        )

    if DATABASE_URL:
        import psycopg

        ensure_migrated()
        connection = psycopg.connect(DATABASE_URL, connect_timeout=8)

        try:
            with _schema_lock:
                if not _initialized:
                    with connection.cursor() as cursor:
                        schema_lock(cursor)
                        cursor.execute(
                            """
                            CREATE TABLE IF NOT EXISTS bus_positions (
                                id BIGSERIAL PRIMARY KEY,
                                bus_id VARCHAR(80) NOT NULL,
                                source_timestamp TEXT NOT NULL DEFAULT '',
                                event_time DOUBLE PRECISION NOT NULL,
                                latitude DOUBLE PRECISION NOT NULL,
                                longitude DOUBLE PRECISION NOT NULL,
                                speed DOUBLE PRECISION,
                                UNIQUE (bus_id, source_timestamp, latitude, longitude)
                            )
                            """
                        )
                        cursor.execute(
                            "CREATE INDEX IF NOT EXISTS idx_bus_positions_bus_time ON bus_positions(bus_id, event_time DESC)"
                        )
                        cursor.execute("CREATE INDEX IF NOT EXISTS idx_bus_positions_event_time ON bus_positions(event_time)")
                        cursor.execute(
                            """
                            CREATE TABLE IF NOT EXISTS gps_validation_log (
                                id BIGSERIAL PRIMARY KEY,
                                recorded_at TEXT NOT NULL,
                                bus_id VARCHAR(80),
                                upstream_id TEXT,
                                status VARCHAR(20) NOT NULL,
                                reason TEXT NOT NULL,
                                event_timestamp TEXT,
                                latitude DOUBLE PRECISION,
                                longitude DOUBLE PRECISION,
                                details TEXT
                            )
                            """
                        )
                        cursor.execute(
                            """
                            CREATE TABLE IF NOT EXISTS ingestion_log (
                                id BIGSERIAL PRIMARY KEY,
                                recorded_at TEXT NOT NULL,
                                buses_received INTEGER NOT NULL,
                                buses_accepted INTEGER NOT NULL,
                                buses_rejected INTEGER NOT NULL,
                                avg_gps_age_seconds DOUBLE PRECISION,
                                upstream_latency_ms DOUBLE PRECISION,
                                anomalies_detected INTEGER NOT NULL DEFAULT 0
                            )
                            """
                        )
                        secure_tracker_table(cursor, "bus_positions")
                        secure_tracker_table(cursor, "gps_validation_log")
                        secure_tracker_table(cursor, "ingestion_log")
                    connection.commit()
                    _initialized = True

        except Exception:
            connection.close()
            raise

        return connection

    connection = sqlite3.connect(SQLITE_PATH, timeout=10)

    try:
        with _schema_lock:
            if not _initialized:
                connection.execute(
                    """
                    CREATE TABLE IF NOT EXISTS bus_positions (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        bus_id TEXT NOT NULL,
                        source_timestamp TEXT NOT NULL DEFAULT '',
                        event_time REAL NOT NULL,
                        latitude REAL NOT NULL,
                        longitude REAL NOT NULL,
                        speed REAL,
                        UNIQUE (bus_id, source_timestamp, latitude, longitude)
                    )
                    """
                )
                connection.execute(
                    "CREATE INDEX IF NOT EXISTS idx_bus_positions_bus_time ON bus_positions(bus_id, event_time DESC)"
                )
                connection.execute("CREATE INDEX IF NOT EXISTS idx_bus_positions_event_time ON bus_positions(event_time)")
                connection.execute(
                    """
                    CREATE TABLE IF NOT EXISTS gps_validation_log (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        recorded_at TEXT NOT NULL,
                        bus_id TEXT,
                        upstream_id TEXT,
                        status TEXT NOT NULL,
                        reason TEXT NOT NULL,
                        event_timestamp TEXT,
                        latitude REAL,
                        longitude REAL,
                        details TEXT
                    )
                    """
                )
                connection.execute(
                    """
                    CREATE TABLE IF NOT EXISTS ingestion_log (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        recorded_at TEXT NOT NULL,
                        buses_received INTEGER NOT NULL,
                        buses_accepted INTEGER NOT NULL,
                        buses_rejected INTEGER NOT NULL,
                        avg_gps_age_seconds REAL,
                        upstream_latency_ms REAL,
                        anomalies_detected INTEGER NOT NULL DEFAULT 0
                    )
                    """
                )
                connection.commit()
                _initialized = True

    except Exception:
        connection.close()
        raise

    return connection


def _parse_timestamp(value):
    return parse_gps_timestamp(value)


def _safe_float(value, default=0.0):
    try:
        number = float(value)
        return number if math.isfinite(number) else default
    except (TypeError, ValueError):
        return default


def _insert_positions(connection, rows):
    if DATABASE_URL:
        with connection.cursor() as cursor:
            cursor.execute("SET LOCAL statement_timeout = '5s'")
            for offset in range(0, len(rows), 500):
                batch = rows[offset:offset + 500]
                cursor.execute(
                    """
                    INSERT INTO bus_positions (bus_id, source_timestamp, event_time, latitude, longitude, speed)
                    SELECT * FROM unnest(%s::varchar[], %s::text[], %s::double precision[], %s::double precision[], %s::double precision[], %s::double precision[])
                    ON CONFLICT (bus_id, source_timestamp, latitude, longitude) DO NOTHING
                    """, tuple(list(col) for col in zip(*batch)),
                )
    else:
        connection.executemany(
            """
            INSERT OR IGNORE INTO bus_positions
            (bus_id, source_timestamp, event_time, latitude, longitude, speed)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            rows,
        )


def _insert_validation_batch(cursor, rows):
    # Each audit call uses a single recorded_at. Preserve exact trace strings,
    # including unusual identifiers and rejected fixes without a stages list.
    columns = tuple([float(v) if i in (6, 7) and v is not None else
                     None if v is None else str(v) for v in column]
                    for i, column in enumerate(zip(*rows)))
    if len(rows) < 8 or os.getenv("COMPACT_GPS_AUDIT", "1") == "0":
        cursor.execute("""
            INSERT INTO gps_validation_log
            (recorded_at, bus_id, upstream_id, status, reason,
             event_timestamp, latitude, longitude, details)
            SELECT * FROM unnest(%s::text[], %s::text[], %s::text[], %s::text[],
                %s::text[], %s::text[], %s::double precision[], %s::double precision[], %s::text[])
            """, columns)
        return

    # Postgres arrays are one-based. Send each common stage suffix once.
    suffixes, prefixes, indices = {}, [], []
    for details in columns[8]:
        prefix, marker, stages = details.partition(", 'stages': ")
        prefixes.append(prefix)
        indices.append(suffixes.setdefault(marker + stages, len(suffixes) + 1))
    cursor.execute("""
        INSERT INTO gps_validation_log
        (recorded_at, bus_id, upstream_id, status, reason,
         event_timestamp, latitude, longitude, details)
        SELECT %s::text, b, u, s, r, t, lat, lon, detail_prefix || (%s::text[])[suffix_idx]
        FROM unnest(%s::text[], %s::text[], %s::text[], %s::text[], %s::text[],
                    %s::double precision[], %s::double precision[], %s::text[], %s::integer[])
             WITH ORDINALITY AS batch(b,u,s,r,t,lat,lon,detail_prefix,suffix_idx,seq)
        ORDER BY seq
        """, (columns[0][0], list(suffixes), *columns[1:8], prefixes, indices))


@retry_contention
def record_validation_audit(validation):
    recorded_at = datetime.now(timezone.utc).isoformat()
    rows = []

    for item in validation.get("accepted", []):
        rows.append((
            recorded_at, item.get("bus_id"), item.get("upstream_id"),
            "accepted", "accepted", item.get("timestamp"),
            item.get("latitude"), item.get("longitude"),
            str(item.get("validation_trace") or {}),
        ))

    for item in validation.get("rejected", []):
        details = item.get("details") or {}
        rows.append((
            recorded_at, item.get("bus_id"), item.get("upstream_id"),
            "rejected", item.get("reason") or "unknown",
            item.get("timestamp"), details.get("latitude"),
            details.get("longitude"), str(details),
        ))

    if not rows:
        return
    connection = _connect()
    try:
        rows = rows[-MAX_VALIDATION_LOG_ROWS:]
        if DATABASE_URL:
            with connection.cursor() as cursor:
                writer_lock(cursor, VALIDATION_LOG_LOCK)
                cursor.execute(
                    """
                    SELECT COUNT(*) FROM gps_validation_log
                    """
                )
                current_count = int(cursor.fetchone()[0] or 0)
                excess = current_count + len(rows) - MAX_VALIDATION_LOG_ROWS
                if excess > 0:
                    cursor.execute("DELETE FROM gps_validation_log WHERE id IN (SELECT id FROM gps_validation_log ORDER BY id LIMIT %s)", (excess,))
                _insert_validation_batch(cursor, rows)
        else:
            current_count = int(
                connection.execute("SELECT COUNT(*) FROM gps_validation_log").fetchone()[0] or 0
            )
            if current_count + len(rows) > MAX_VALIDATION_LOG_ROWS:
                connection.execute("DELETE FROM gps_validation_log WHERE id IN (SELECT id FROM gps_validation_log ORDER BY id LIMIT ?)", (current_count + len(rows) - MAX_VALIDATION_LOG_ROWS,))
            connection.executemany(
                """
                INSERT INTO gps_validation_log
                (recorded_at, bus_id, upstream_id, status, reason,
                 event_timestamp, latitude, longitude, details)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                rows,
            )
        connection.commit()
    finally:
        connection.close()


@retry_contention
def record_ingestion_log(
    recorded_at,
    buses_received,
    buses_accepted,
    buses_rejected,
    avg_gps_age_seconds,
    upstream_latency_ms,
    anomalies_detected,
):
    connection = _connect()
    try:
        values = (
            recorded_at,
            int(buses_received),
            int(buses_accepted),
            int(buses_rejected),
            avg_gps_age_seconds,
            upstream_latency_ms,
            int(anomalies_detected),
        )

        if DATABASE_URL:
            with connection.cursor() as cursor:
                writer_lock(cursor, INGESTION_LOG_LOCK)
                cursor.execute("SELECT COUNT(*) FROM ingestion_log")
                current_count = int(cursor.fetchone()[0] or 0)
                if current_count + 1 > MAX_INGESTION_LOG_ROWS:
                    cursor.execute("DELETE FROM ingestion_log WHERE id IN (SELECT id FROM ingestion_log ORDER BY id LIMIT %s)", (current_count + 1 - MAX_INGESTION_LOG_ROWS,))
                cursor.execute(
                    """
                    INSERT INTO ingestion_log
                    (recorded_at, buses_received, buses_accepted, buses_rejected,
                     avg_gps_age_seconds, upstream_latency_ms, anomalies_detected)
                    VALUES (%s, %s, %s, %s, %s, %s, %s)
                    """,
                    values,
                )
        else:
            current_count = int(
                connection.execute("SELECT COUNT(*) FROM ingestion_log").fetchone()[0] or 0
            )
            if current_count + 1 > MAX_INGESTION_LOG_ROWS:
                connection.execute("DELETE FROM ingestion_log WHERE id IN (SELECT id FROM ingestion_log ORDER BY id LIMIT ?)", (current_count + 1 - MAX_INGESTION_LOG_ROWS,))
            connection.execute(
                """
                INSERT INTO ingestion_log
                (recorded_at, buses_received, buses_accepted, buses_rejected,
                 avg_gps_age_seconds, upstream_latency_ms, anomalies_detected)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                values,
            )

        connection.commit()
    finally:
        connection.close()


def _prune_positions(connection, now=None):
    now = time.time() if now is None else now
    bounds = (now - GPS_ARCHIVE_SECONDS, now + 120)
    if DATABASE_URL:
        with connection.cursor() as cursor:
            cursor.execute("SET LOCAL statement_timeout = '5s'")
            cursor.execute("DELETE FROM bus_positions WHERE event_time < %s OR event_time > %s", bounds)
    else:
        connection.execute("DELETE FROM bus_positions WHERE event_time < ? OR event_time > ?", bounds)


def _latest_event_time(connection, bus_id):
    if DATABASE_URL:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT event_time FROM bus_positions WHERE bus_id = %s ORDER BY event_time DESC, id DESC LIMIT 1",
                (bus_id,),
            )
            row = cursor.fetchone()
    else:
        row = connection.execute(
            "SELECT event_time FROM bus_positions WHERE bus_id = ? ORDER BY event_time DESC, id DESC LIMIT 1",
            (bus_id,),
        ).fetchone()

    return float(row[0]) if row else None


def _is_plausible_transition(connection, bus_id, event_time, latitude, longitude, speed):
    latest_time = _latest_event_time(connection, bus_id)

    if latest_time is not None and event_time <= latest_time:
        return False

    if latest_time is None:
        return True

    if DATABASE_URL:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT latitude, longitude, speed
                FROM bus_positions
                WHERE bus_id = %s
                ORDER BY event_time DESC, id DESC
                LIMIT 1
                """,
                (bus_id,),
            )
            row = cursor.fetchone()
    else:
        row = connection.execute(
            """
            SELECT latitude, longitude, speed
            FROM bus_positions
            WHERE bus_id = ?
            ORDER BY event_time DESC, id DESC
            LIMIT 1
            """,
            (bus_id,),
        ).fetchone()

    if not row:
        return True

    delta_seconds = event_time - latest_time
    if delta_seconds <= 0:
        return False

    distance_km = calculate_distance(float(row[0]), float(row[1]), latitude, longitude)
    implied_speed = distance_km / (delta_seconds / 3600.0)
    reference_speed = max(float(row[2] or 0.0), float(speed or 0.0))

    return not (
        distance_km > 0.8
        and implied_speed > max(130.0, reference_speed + 90.0)
    )


@retry_contention
def load_latest_points(bus_ids):
    connection = _connect()
    points = {}

    try:
        for bus_id in bus_ids:
            normalized_id = str(bus_id).strip().upper()

            if DATABASE_URL:
                with connection.cursor() as cursor:
                    cursor.execute(
                        """
                        SELECT source_timestamp, event_time, latitude, longitude, speed
                        FROM bus_positions
                        WHERE bus_id = %s
                        ORDER BY event_time DESC, id DESC
                        LIMIT 1
                        """,
                        (normalized_id,),
                    )
                    row = cursor.fetchone()
            else:
                row = connection.execute(
                    """
                    SELECT source_timestamp, event_time, latitude, longitude, speed
                    FROM bus_positions
                    WHERE bus_id = ?
                    ORDER BY event_time DESC, id DESC
                    LIMIT 1
                    """,
                    (normalized_id,),
                ).fetchone()

            if row:
                points[normalized_id] = {
                    "timestamp": row[0],
                    "event_time": float(row[1]),
                    "latitude": float(row[2]),
                    "longitude": float(row[3]),
                    "speed": float(row[4] or 0.0),
                }
    finally:
        connection.close()

    return points



@retry_contention
def load_recent_points(bus_ids, limit=10):
    connection = _connect()
    points = {}

    try:
        for bus_id in bus_ids:
            normalized_id = str(bus_id).strip().upper()
            if not normalized_id:
                continue

            if DATABASE_URL:
                with connection.cursor() as cursor:
                    cursor.execute(
                        """
                        SELECT source_timestamp, event_time, latitude, longitude, speed
                        FROM bus_positions
                        WHERE bus_id = %s
                        ORDER BY event_time DESC, id DESC
                        LIMIT %s
                        """,
                        (normalized_id, max(2, min(int(limit), 10))),
                    )
                    rows = cursor.fetchall()
            else:
                rows = connection.execute(
                    """
                    SELECT source_timestamp, event_time, latitude, longitude, speed
                    FROM bus_positions
                    WHERE bus_id = ?
                    ORDER BY event_time DESC, id DESC
                    LIMIT ?
                    """,
                    (normalized_id, max(2, min(int(limit), 10))),
                ).fetchall()

            if rows:
                points[normalized_id] = [
                    {
                        "timestamp": row[0],
                        "time": float(row[1]),
                        "latitude": float(row[2]),
                        "longitude": float(row[3]),
                        "speed": float(row[4] or 0.0),
                    }
                    for row in reversed(rows)
                ]
    finally:
        connection.close()

    return points

@retry_contention
def record_positions(buses, cleanup=False):
    now = time.time()
    rows = []
    seen = set()
    for bus in buses:
        bus_id = str(bus.get("bus_id") or "").strip().upper()
        lat = _safe_float(bus.get("latitude"), math.nan)
        lon = _safe_float(bus.get("longitude"), math.nan)
        speed = _safe_float(bus.get("speed"), math.nan)
        stamp = str(bus.get("source_timestamp") or bus.get("timestamp") or "").strip()
        # Persist the exact normalized timestamp accepted by the collector.
        event_time = _parse_timestamp(bus.get("time")) if bus.get("time") is not None else _parse_timestamp(stamp)
        if (not bus_id or event_time is None or not now - GPS_HISTORY_SECONDS <= event_time <= now + 120
            or not -90 <= lat <= 90 or not -180 <= lon <= 180 or not 0 <= speed <= 120
            or bus.get("speed_valid") is False or bus.get("vehicle_status") == "no_signal"):
            continue
        key = (bus_id, stamp, lat, lon)
        if key in seen:
            continue
        seen.add(key)
        rows.append((bus_id, stamp, event_time, lat, lon, speed))
    if not rows and not cleanup:
        return
    connection = _connect()
    try:
        if DATABASE_URL:
            with connection.cursor() as cursor:
                writer_lock(cursor, GPS_WRITE_LOCK)
        if rows:
            _insert_positions(connection, sorted(rows, key=lambda r: (r[0], r[2], r[1], r[3], r[4])))
        if cleanup:
            _prune_positions(connection, now=now)
        connection.commit()
    finally:
        connection.close()


@retry_contention
def load_histories(bus_ids=None):
    """Read all genuine fixes in the rolling window, optionally filtered by bus."""
    ids = None if bus_ids is None else sorted({str(b).strip().upper() for b in bus_ids if str(b).strip()})
    histories = {b: [] for b in ids or []}
    if ids == []:
        return histories
    now = time.time()
    bounds = (now - GPS_HISTORY_SECONDS, now + 120)
    connection = _connect()
    try:
        if DATABASE_URL:
            with connection.cursor() as cursor:
                cursor.execute("SET LOCAL statement_timeout = '5s'")
                sql = "SELECT bus_id, event_time, latitude, longitude, speed FROM bus_positions WHERE event_time >= %s AND event_time <= %s"
                params = bounds
                if ids is not None:
                    sql += " AND bus_id = ANY(%s)"
                    params = (*bounds, ids)
                cursor.execute(sql + " ORDER BY bus_id, event_time ASC, id ASC", params)
                rows = cursor.fetchall()
        else:
            sql = "SELECT bus_id, event_time, latitude, longitude, speed FROM bus_positions WHERE event_time >= ? AND event_time <= ?"
            params = bounds
            if ids is not None:
                sql += " AND bus_id IN (" + ",".join("?" for _ in ids) + ")"
                params = (*bounds, *ids)
            rows = connection.execute(sql + " ORDER BY bus_id, event_time ASC, id ASC", params).fetchall()
        for bus_id, stamp, lat, lon, speed in rows:
            if speed is None or not all(math.isfinite(float(v)) for v in (stamp, lat, lon, speed)) or not 0 <= float(speed) <= 120:
                continue
            histories.setdefault(bus_id, []).append({"time": float(stamp), "latitude": float(lat), "longitude": float(lon), "speed": float(speed)})
        return histories
    finally:
        connection.close()


def _bearing(lat1, lon1, lat2, lon2):
    lat1_rad = math.radians(lat1)
    lat2_rad = math.radians(lat2)
    delta_lon = math.radians(lon2 - lon1)

    y = math.sin(delta_lon) * math.cos(lat2_rad)
    x = (
        math.cos(lat1_rad) * math.sin(lat2_rad)
        - math.sin(lat1_rad) * math.cos(lat2_rad) * math.cos(delta_lon)
    )

    return (math.degrees(math.atan2(y, x)) + 360) % 360


def _angle_difference(first, second):
    difference = abs(first - second)
    return 360 - difference if difference > 180 else difference


def _transition_features(history):
    features = []

    for index in range(1, len(history)):
        previous = history[index - 1]
        current = history[index]
        delta_seconds = current["time"] - previous["time"]

        if delta_seconds < 2:
            continue

        distance = calculate_distance(
            previous["latitude"],
            previous["longitude"],
            current["latitude"],
            current["longitude"],
        )
        implied_speed = distance / (delta_seconds / 3600)
        speed_delta = abs(current["speed"] - previous["speed"])
        turn_change = 0.0

        if index >= 2:
            before = history[index - 2]
            first_bearing = _bearing(
                before["latitude"],
                before["longitude"],
                previous["latitude"],
                previous["longitude"],
            )
            second_bearing = _bearing(
                previous["latitude"],
                previous["longitude"],
                current["latitude"],
                current["longitude"],
            )
            turn_change = _angle_difference(first_bearing, second_bearing)

        features.append(
            [distance, implied_speed, speed_delta, turn_change]
        )

    return features


def _build_anomaly_model(histories):
    training_rows = []

    for history in histories.values():
        training_rows.extend(_transition_features(history))

    if len(training_rows) < 30:
        return None

    model = IsolationForest(
        n_estimators=80,
        contamination="auto",
        random_state=42,
        n_jobs=-1,
    )
    model.fit(training_rows)
    return model


def _trajectory_prediction(history):
    if len(history) < MIN_MODEL_POINTS:
        return None

    points = history[-MODEL_HISTORY:]
    first_time = points[0]["time"]
    x_values = [[(point["time"] - first_time) / 60.0] for point in points]
    span_minutes = x_values[-1][0] - x_values[0][0]

    if span_minutes < 1.0:
        return None

    latitude_model = Ridge(alpha=0.0001)
    longitude_model = Ridge(alpha=0.0001)

    latitude_model.fit(x_values, [point["latitude"] for point in points])
    longitude_model.fit(x_values, [point["longitude"] for point in points])

    residuals = []

    for x_value, point in zip(x_values, points):
        predicted_latitude = float(latitude_model.predict([x_value])[0])
        predicted_longitude = float(longitude_model.predict([x_value])[0])

        residuals.append(
            calculate_distance(
                point["latitude"],
                point["longitude"],
                predicted_latitude,
                predicted_longitude,
            )
        )

    residual_km = sum(residuals) / len(residuals)
    current = points[-1]
    observed_speeds = [point["speed"] for point in points[-5:] if point["speed"] > 0]
    speed_reference = sum(observed_speeds) / len(observed_speeds) if observed_speeds else 25.0

    future = {}

    for horizon_minutes in (1, 3, 5):
        current_x = x_values[-1][0]
        future_x = [[current_x + horizon_minutes]]

        predicted_latitude = float(latitude_model.predict(future_x)[0])
        predicted_longitude = float(longitude_model.predict(future_x)[0])

        displacement = calculate_distance(
            current["latitude"],
            current["longitude"],
            predicted_latitude,
            predicted_longitude,
        )

        maximum_displacement = max(
            0.35,
            speed_reference * horizon_minutes / 60.0 * 1.65 + 0.25,
        )

        if displacement > maximum_displacement and displacement > 0:
            ratio = maximum_displacement / displacement
            predicted_latitude = current["latitude"] + (
                predicted_latitude - current["latitude"]
            ) * ratio
            predicted_longitude = current["longitude"] + (
                predicted_longitude - current["longitude"]
            ) * ratio

        future[horizon_minutes] = {
            "latitude": round(predicted_latitude, 6),
            "longitude": round(predicted_longitude, 6),
        }

    confidence = 0.22
    confidence += min(0.25, len(points) * 0.025)
    confidence += min(0.22, span_minutes * 0.035)
    confidence += 0.31 * max(0.0, 1.0 - min(residual_km / 0.30, 1.0))
    confidence = max(0.0, min(0.97, confidence))

    return {
        "predicted_1m": future[1],
        "predicted_3m": future[3],
        "predicted_5m": future[5],
        "confidence": round(confidence, 2),
        "residual_km": round(residual_km, 3),
        "history_points": len(points),
        "history_span_minutes": round(span_minutes, 1),
    }


def _analyze_single(bus, history, anomaly_model):
    transition_features = _transition_features(history)
    latest_features = transition_features[-1] if transition_features else None

    anomaly_score = None

    if anomaly_model is not None and latest_features:
        anomaly_score = float(
            anomaly_model.decision_function([latest_features])[0]
        )

    implied_speed = latest_features[1] if latest_features else None
    current_speed = _safe_float(bus.get("speed"), 0.0)

    hard_teleport = False

    if implied_speed is not None:
        hard_teleport = (
            implied_speed > 120.0
            or (
                implied_speed > max(current_speed + 70.0, 100.0)
                and latest_features[0] > 1.5
            )
        )

    latitude = _safe_float(bus.get("latitude"), math.nan)
    longitude = _safe_float(bus.get("longitude"), math.nan)

    invalid_region = not (
        27.70 <= latitude <= 29.20
        and 76.70 <= longitude <= 78.10
    )

    fleet_outlier = anomaly_score is not None and anomaly_score < 0.0
    gps_anomaly = bool(hard_teleport or invalid_region or fleet_outlier)

    prediction = _trajectory_prediction(history)
    prediction_confidence = prediction["confidence"] if prediction else 0.0

    prediction_applied = bool(
        gps_anomaly and prediction and prediction_confidence >= 0.72
    )

    fix_age = bus.get("fix_age_seconds")
    route_confidence = str(
        bus.get("route_match_confidence")
        or bus.get("route_confidence")
        or ""
    ).lower()
    route_off_route = bus.get("route_match_status") == "off_route"
    moving = current_speed >= 3 and str(bus.get("vehicle_status") or "").lower() not in {
        "stationary",
        "no_signal",
    }

    confidence_reasons = [
        {
            "rule": "gps_age",
            "value": fix_age,
            "effect": "positive" if fix_age is not None and fix_age <= 30 else "degraded",
        },
        {
            "rule": "route_match",
            "value": route_confidence or None,
            "effect": "positive" if route_confidence == "high" else "degraded",
        },
        {
            "rule": "consecutive_valid_fixes",
            "value": len(history),
            "effect": "positive" if len(history) >= 5 else "degraded",
        },
    ]

    if route_off_route:
        confidence_reasons.append({
            "rule": "route_match",
            "value": bus.get("route_match_distance_m"),
            "effect": "degraded",
        })

    if route_off_route:
        confidence_reasons.append({
            "rule": "route_match",
            "value": bus.get("route_match_distance_m"),
            "effect": "degraded",
        })

    if gps_anomaly:
        confidence_reasons.append({
            "rule": "gps_anomaly",
            "value": bus.get("gps_anomaly_reason"),
            "effect": "degraded",
        })

    if prediction_applied:
        confidence_reasons.append({
            "rule": "interpolation",
            "effect": "downgrade",
        })

    if bus.get("speed_valid") is False:
        confidence_reasons.append({
            "rule": "speed_validity",
            "value": bus.get("speed"),
            "effect": "degraded",
        })

    if fix_age is None or fix_age > 180:
        position_confidence = "low"
        position_type = "last_known"
    elif (
        fix_age <= 30
        and bus.get("speed_valid", True)
        and route_confidence == "high"
        and not gps_anomaly
        and not route_off_route
        and not prediction_applied
    ):
        position_confidence = "high"
        position_type = "live"
    else:
        position_confidence = "medium"
        position_type = "estimated"

    if position_confidence == "low":
        user_confidence_label = "Last known"
    elif position_confidence == "high":
        user_confidence_label = "Live · High confidence"
    else:
        user_confidence_label = "Estimated · Medium confidence"

    if not moving and position_confidence == "high":
        confidence_reasons.append({
            "rule": "movement_state",
            "value": "stationary",
            "effect": "informational",
        })

    result = {
        "gps_anomaly": gps_anomaly,
        "gps_anomaly_score": round(anomaly_score, 3) if anomaly_score is not None else None,
        "gps_anomaly_reason": (
            "invalid_region"
            if invalid_region
            else "impossible_jump"
            if hard_teleport
            else "fleet_motion_outlier"
            if fleet_outlier
            else None
        ),
        "prediction_available": bool(prediction),
        "prediction_confidence": prediction_confidence,
        "prediction_applied": prediction_applied,
        "gps_confidence": position_confidence,
        "position_confidence": position_confidence,
        "confidence_reasons": confidence_reasons,
        "confidence_label": user_confidence_label,
        "gps_age_seconds": bus.get("fix_age_seconds"),
        "position_type": position_type,
        "validated_latitude": latitude,
        "validated_longitude": longitude,
        "route_match_status": bus.get("route_match_status"),
        "route_match_distance_m": bus.get("route_match_distance_m"),
        "route_progress": bus.get("route_progress"),
        "route_match_confidence": bus.get("route_match_confidence"),
        "estimated_latitude": bus.get("map_matched_latitude", latitude),
        "estimated_longitude": bus.get("map_matched_longitude", longitude),
        "route_match_status": bus.get("route_match_status"),
        "route_match_distance_m": bus.get("route_match_distance_m"),
        "route_progress": bus.get("route_progress"),
        "route_match_confidence": bus.get("route_match_confidence"),
        "estimated_latitude": bus.get("map_matched_latitude", latitude),
        "estimated_longitude": bus.get("map_matched_longitude", longitude),
        "prediction_source": "ML_Ridge_Trajectory" if prediction else None,
        "predicted_latitude": prediction["predicted_1m"]["latitude"] if prediction else None,
        "predicted_longitude": prediction["predicted_1m"]["longitude"] if prediction else None,
        "predicted_3m": prediction["predicted_3m"] if prediction else None,
        "predicted_5m": prediction["predicted_5m"] if prediction else None,
        "prediction_residual_km": prediction["residual_km"] if prediction else None,
        "prediction_history_points": prediction["history_points"] if prediction else len(history),
        "history_validation": "ordered_deduplicated_plausible",
        "prediction_history_minutes": prediction["history_span_minutes"] if prediction else 0,
        "implied_speed_kmh": round(implied_speed, 1) if implied_speed is not None else None,
        "gps_history_points": len(history),
        "prediction_history": [
            {
                "latitude": round(point["latitude"], 6),
                "longitude": round(point["longitude"], 6),
                "speed": round(point["speed"], 1),
                "time": datetime.fromtimestamp(
                    point["time"],
                    timezone.utc,
                ).isoformat(),
            }
            for point in history[-MAX_HISTORY:]
        ],
        "prediction_updated_at": datetime.now(timezone.utc).isoformat(),
    }

    if prediction_applied:
        result["display_latitude"] = prediction["predicted_1m"]["latitude"]
        result["display_longitude"] = prediction["predicted_1m"]["longitude"]
        result["display_position_type"] = "estimated"
    elif bus.get("route_match_status") == "matched":
        result["display_latitude"] = bus.get("map_matched_latitude", latitude)
        result["display_longitude"] = bus.get("map_matched_longitude", longitude)
        result["display_position_type"] = "estimated"
    else:
        result["display_latitude"] = latitude
        result["display_longitude"] = longitude
        result["display_position_type"] = "live" if position_confidence == "high" else "last_known"

    return result


def prepare_histories(buses):
    bus_ids = [
        str(bus.get("bus_id") or "").strip().upper()
        for bus in buses
        if bus.get("bus_id")
    ]

    if not bus_ids:
        return {}

    record_positions(buses)
    return load_histories(bus_ids)



def analyze_buses(buses, histories=None):
    if histories is None:
        histories = prepare_histories(buses)

    anomaly_model = _build_anomaly_model(histories)
    analysis = {}

    for bus in buses:
        bus_id = str(bus.get("bus_id") or "").strip().upper()

        if not bus_id:
            continue

        analysis[bus_id] = _analyze_single(
            bus,
            histories.get(bus_id, []),
            anomaly_model,
        )

    return analysis
