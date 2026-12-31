import json
import os
import queue
import time as clock
import secrets
import sqlite3
import threading
from urllib.parse import urlparse
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

from services.table_security import secure_tracker_table

INDIA_TIMEZONE = timezone(timedelta(hours=5, minutes=30))

from services.database_config import CONFIG

DATABASE_URL = CONFIG["analytics"]
SQLITE_PATH = os.getenv("ANALYTICS_SQLITE_PATH", "/tmp/noidabus_analytics.sqlite3")

ALLOWED_EVENTS = {
    "notification_permission",
    "trip_search", "arrival_error", "nearby_performance",
    "app_open",
    "first_open",
    "app_heartbeat",
    "apk_download_requested",
    "page_view",
    "routes_opened",
    "fleet_map_opened",
    "favorite_added",
    "favorite_removed",
    "favorites_opened",
    "bus_follow_toggled",
    "movement_trail_opened",
    "playback_opened",
    "eta_requested",
    "settings_opened",
    "refresh",
    "location_used",
    "location_demand",
    "search_area_demand",
    "place_search",
    "bus_selected",
    "bus_shared",
    "location_shared",
    "feedback_opened",
    "feedback_submitted",
    "report_opened",
    "report_submitted",
    "pwa_install",
    "apk_download_clicked",
}
_initialized = False
_event_queue = queue.Queue(maxsize=1000)
_event_worker = None
_event_worker_lock = threading.Lock()

EVENT_COLUMNS = {
    "visitor_id": "VARCHAR(100)",
    "source": "VARCHAR(30)",
    "device_type": "VARCHAR(30)",
    "browser": "VARCHAR(50)",
    "os": "VARCHAR(50)",
    "language": "VARCHAR(20)",
    "referrer": "TEXT",
    "screen_width": "INTEGER",
    "screen_height": "INTEGER",
    "app_version": "VARCHAR(40)",
}


def storage_mode():
    if not DATABASE_URL:
        return "sqlite-ephemeral"

    host = (urlparse(DATABASE_URL).hostname or "").lower()
    if host.endswith(".supabase.co") or host.endswith(".pooler.supabase.com"):
        return "supabase-postgresql"

    return "postgresql"


def _connect():
    if DATABASE_URL:
        import psycopg
        return psycopg.connect(DATABASE_URL, connect_timeout=8)

    return sqlite3.connect(SQLITE_PATH, timeout=10)


def _init_db():
    global _initialized

    if _initialized:
        return

    connection = _connect()

    try:
        if DATABASE_URL:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    CREATE TABLE IF NOT EXISTS analytics_events (
                        id BIGSERIAL PRIMARY KEY,
                        event_name VARCHAR(80) NOT NULL,
                        event_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                        path TEXT,
                        session_id VARCHAR(100),
                        visitor_id VARCHAR(100),
                        source VARCHAR(30),
                        device_type VARCHAR(30),
                        browser VARCHAR(50),
                        os VARCHAR(50),
                        language VARCHAR(20),
                        referrer TEXT,
                        screen_width INTEGER,
                        screen_height INTEGER,
                        app_version VARCHAR(40),
                        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
                        coarse_lat DOUBLE PRECISION,
                        coarse_lon DOUBLE PRECISION
                    )
                    """
                )
                for name, sql_type in EVENT_COLUMNS.items():
                    cursor.execute(
                        f"ALTER TABLE analytics_events ADD COLUMN IF NOT EXISTS {name} {sql_type}"
                    )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_analytics_events_time ON analytics_events(event_time)"
                )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_analytics_events_name ON analytics_events(event_name)"
                )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_analytics_events_session ON analytics_events(session_id)"
                )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_analytics_events_visitor ON analytics_events(visitor_id)"
                )
                cursor.execute(
                    "CREATE INDEX IF NOT EXISTS idx_analytics_events_source ON analytics_events(source)"
                )
                secure_tracker_table(cursor, "analytics_events")
        else:
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS analytics_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_name TEXT NOT NULL,
                    event_time TEXT NOT NULL,
                    path TEXT,
                    session_id TEXT,
                    visitor_id TEXT,
                    source TEXT,
                    device_type TEXT,
                    browser TEXT,
                    os TEXT,
                    language TEXT,
                    referrer TEXT,
                    screen_width INTEGER,
                    screen_height INTEGER,
                    app_version TEXT,
                    metadata TEXT NOT NULL DEFAULT '{}',
                    coarse_lat REAL,
                    coarse_lon REAL
                )
                """
            )
            existing = {
                row[1]
                for row in connection.execute("PRAGMA table_info(analytics_events)").fetchall()
            }
            sqlite_types = {
                "visitor_id": "TEXT",
                "source": "TEXT",
                "device_type": "TEXT",
                "browser": "TEXT",
                "os": "TEXT",
                "language": "TEXT",
                "referrer": "TEXT",
                "screen_width": "INTEGER",
                "screen_height": "INTEGER",
                "app_version": "TEXT",
            }
            for name, sql_type in sqlite_types.items():
                if name not in existing:
                    connection.execute(
                        f"ALTER TABLE analytics_events ADD COLUMN {name} {sql_type}"
                    )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_analytics_events_time ON analytics_events(event_time)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_analytics_events_name ON analytics_events(event_name)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_analytics_events_session ON analytics_events(session_id)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_analytics_events_visitor ON analytics_events(visitor_id)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS idx_analytics_events_source ON analytics_events(source)"
            )

        connection.commit()
        _initialized = True
    finally:
        connection.close()


def _clean_text(value, limit):
    if value is None:
        return None
    return str(value)[:limit] or None


def _clean_metadata(metadata):
    if not isinstance(metadata, dict):
        return {}

    cleaned = {}

    for key, value in metadata.items():
        key = str(key)[:40]
        if key == "place":
            continue

        if isinstance(value, (str, int, float, bool)) or value is None:
            cleaned[key] = value

    return cleaned


def _write_event(
    event_name,
    path=None,
    session_id=None,
    visitor_id=None,
    source="web",
    device_type=None,
    browser=None,
    os_name=None,
    language=None,
    referrer=None,
    screen_width=None,
    screen_height=None,
    app_version=None,
    metadata=None,
    coarse_lat=None,
    coarse_lon=None,
    _connection=None,
):
    if event_name not in ALLOWED_EVENTS:
        return False

    _init_db()

    metadata = {} if event_name == "place_search" else _clean_metadata(metadata)
    path = _clean_text(path, 500)
    session_id = _clean_text(session_id, 100)
    visitor_id = _clean_text(visitor_id, 100)
    source = _clean_text(source or "web", 30) or "web"
    device_type = _clean_text(device_type, 30)
    browser = _clean_text(browser, 50)
    os_name = _clean_text(os_name, 50)
    language = _clean_text(language, 20)
    referrer = _clean_text(referrer, 300)
    app_version = _clean_text(app_version, 40)

    screen_width = int(screen_width) if isinstance(screen_width, (int, float)) else None
    screen_height = int(screen_height) if isinstance(screen_height, (int, float)) else None

    values = (
        event_name,
        path,
        session_id,
        visitor_id,
        source,
        device_type,
        browser,
        os_name,
        language,
        referrer,
        screen_width,
        screen_height,
        app_version,
        json.dumps(metadata),
        coarse_lat,
        coarse_lon,
    )

    if DATABASE_URL:
        connection = _connection if _connection is not None else _connect()
        try:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    INSERT INTO analytics_events
                    (
                        event_name, path, session_id, visitor_id, source,
                        device_type, browser, os, language, referrer,
                        screen_width, screen_height, app_version, metadata,
                        coarse_lat, coarse_lon
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    values,
                )
            connection.commit()
        finally:
            if _connection is None:
                connection.close()
    else:
        connection = _connect()
        try:
            connection.execute(
                """
                INSERT INTO analytics_events
                (
                    event_name, event_time, path, session_id, visitor_id, source,
                    device_type, browser, os, language, referrer,
                    screen_width, screen_height, app_version, metadata,
                    coarse_lat, coarse_lon
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    event_name,
                    datetime.now(timezone.utc).isoformat(),
                    *values[1:],
                ),
            )
            connection.commit()
        finally:
            connection.close()

    return True



def _write_event_batch(payloads):
    """Reuse one PostgreSQL connection for a bounded burst; keep per-event commits.

    Synchronous demand writes still commit before acknowledgement. General events
    remain best-effort; no replay after an ambiguous commit or durable queue.
    """
    connection = None
    try:
        if DATABASE_URL:
            _init_db()
            connection = _connect()
        for payload in payloads:
            try:
                if connection is None:
                    _write_event(**payload)
                else:
                    _write_event(**payload, _connection=connection)
            except Exception as error:
                print(f"Analytics event write failed: {type(error).__name__}", flush=True)
                if connection is not None:
                    try:
                        connection.rollback()
                    except Exception:
                        try:
                            connection.close()
                        finally:
                            connection = None
    except Exception as error:
        print(f"Analytics batch connection failed: {type(error).__name__}", flush=True)
    finally:
        if connection is not None:
            connection.close()


def _run_event_worker():
    while True:
        payloads = [_event_queue.get()]
        # Allow a short burst to share a connection without delaying synchronous writes.
        deadline = clock.monotonic() + 0.05
        while len(payloads) < 20:
            try:
                payloads.append(_event_queue.get(timeout=max(0, deadline - clock.monotonic())))
            except queue.Empty:
                break
        try:
            _write_event_batch(payloads)
        except Exception as error:
            print(f"Analytics batch failed: {type(error).__name__}", flush=True)
        finally:
            for _ in payloads:
                _event_queue.task_done()


def record_event(
    event_name,
    path=None,
    session_id=None,
    visitor_id=None,
    source="web",
    device_type=None,
    browser=None,
    os_name=None,
    language=None,
    referrer=None,
    screen_width=None,
    screen_height=None,
    app_version=None,
    metadata=None,
    coarse_lat=None,
    coarse_lon=None,
):
    global _event_worker

    if event_name not in ALLOWED_EVENTS:
        return False

    payload = {
        "event_name": event_name,
        "path": path,
        "session_id": session_id,
        "visitor_id": visitor_id,
        "source": source,
        "device_type": device_type,
        "browser": browser,
        "os_name": os_name,
        "language": language,
        "referrer": referrer,
        "screen_width": screen_width,
        "screen_height": screen_height,
        "app_version": app_version,
        # Older clients may send a selected label. Never enqueue that metadata.
        "metadata": {} if event_name == "place_search" else _clean_metadata(metadata),
        "coarse_lat": coarse_lat,
        "coarse_lon": coarse_lon,
    }

    # First-open acknowledgement must represent a committed write, not a queued event.
    if event_name == "first_open":
        try:
            return _write_event(**payload)
        except Exception as error:
            print(f"First-open write failed: {type(error).__name__}", flush=True)
            return False

    with _event_worker_lock:
        if _event_worker is None or not _event_worker.is_alive():
            _event_worker = threading.Thread(
                target=_run_event_worker,
                name="analytics-writer",
                daemon=True,
            )
            _event_worker.start()

    try:
        _event_queue.put_nowait(payload)
        return True
    except queue.Full:
        print("Analytics event queue full; event dropped", flush=True)
        return False

def record_consented_location(
    latitude,
    longitude,
    path=None,
    session_id=None,
    visitor_id=None,
    source="web",
):
    latitude = round(float(latitude), 2)
    longitude = round(float(longitude), 2)

    return record_event(
        "location_shared",
        path=path,
        session_id=session_id,
        visitor_id=visitor_id,
        source=source,
        metadata={
            "location_mode": "user_consented_approximate",
        },
        coarse_lat=latitude,
        coarse_lon=longitude,
    )


def record_location_demand(latitude, longitude, *, visitor_id, source):
    # Only store the center of a broad 0.05-degree cell (~5 km).
    if source not in {"web", "android", "installed_app", "ios"} or not visitor_id:
        return False
    lat = round(round(float(latitude) / 0.05) * 0.05, 2)
    lon = round(round(float(longitude) / 0.05) * 0.05, 2)
    # A successful response means this event was committed, not merely queued.
    return _write_event("location_demand", visitor_id=visitor_id,
                        source=source, path="/mobile" if source == "android" else "/",
                        coarse_lat=lat, coarse_lon=lon,
                        metadata={"location_mode": "consented_broad_demand_v1"})


def record_search_area(latitude, longitude, *, source):
    if source not in {"web", "android", "installed_app", "ios"} or not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
        return False
    # Selected search destination, NOT the visitor's GPS position.
    # No visitor/session identifiers, search text, device metadata or precise coordinates.
    lat = round(round(float(latitude) / 0.05) * 0.05, 2)
    lon = round(round(float(longitude) / 0.05) * 0.05, 2)
    return _write_event("search_area_demand", source=source, coarse_lat=lat, coarse_lon=lon)


def search_cells_by_platform(rows):
    groups = {"web": Counter(), "app": Counter()}
    for row in rows:
        if row.get("event_name") != "search_area_demand" or row.get("visitor_id") or row.get("session_id"):
            continue
        source = row.get("source")
        platform = "web" if source == "web" else "app" if source in {"android", "installed_app", "ios"} else None
        if platform is None or row.get("coarse_lat") is None or row.get("coarse_lon") is None:
            continue
        groups[platform][(float(row["coarse_lat"]), float(row["coarse_lon"]))] += 1
    return {platform: [
        {"latitude": lat, "longitude": lon, "shares": count}
        for (lat, lon), count in sorted(cells.items(), key=lambda item: (-item[1], item[0]))
    ] for platform, cells in groups.items()}


def _top_search_areas(groups):
    """Summarise only de-identified search cells, including for historical reports."""
    counts = Counter()
    for cells in groups.values():
        for cell in cells:
            counts[(cell["latitude"], cell["longitude"])] += cell["shares"]
    return [
        {"name": f"{lat:.2f}, {lon:.2f}", "count": count}
        for (lat, lon), count in counts.most_common(15)
    ]


def demand_cells_by_platform(rows):
    groups = {"web": defaultdict(set), "app": defaultdict(set)}
    for row in rows:
        if row.get("event_name") != "location_demand" or not row.get("visitor_id"):
            continue
        if row.get("coarse_lat") is None or row.get("coarse_lon") is None:
            continue
        source = row.get("source")
        platform = "web" if source == "web" else "app" if source in {"android", "installed_app", "ios"} else None
        if platform is None:
            continue
        cell = (float(row["coarse_lat"]), float(row["coarse_lon"]))
        groups[platform][cell].add(row["visitor_id"])
    return {platform: [
        {"latitude": lat, "longitude": lon, "shares": len(visitors)}
        for (lat, lon), visitors in sorted(cells.items(), key=lambda item: (-len(item[1]), item[0]))
        if len(visitors) >= 3
    ] for platform, cells in groups.items()}


def _read_rows(days=30, hours=None):
    _init_db()
    now = datetime.now(timezone.utc)
    cutoff = now - (timedelta(hours=hours) if hours is not None else timedelta(days=days))

    connection = _connect()

    try:
        if DATABASE_URL:
            with connection.cursor() as cursor:
                cursor.execute(
                    """
                    SELECT
                        event_name, event_time, path, session_id, visitor_id, source,
                        device_type, browser, os, language, referrer,
                        screen_width, screen_height, app_version,
                        metadata, coarse_lat, coarse_lon
                    FROM analytics_events
                    WHERE event_time >= %s
                    ORDER BY event_time DESC
                    LIMIT 100000
                    """,
                    (cutoff,),
                )
                rows = cursor.fetchall()
        else:
            rows = connection.execute(
                """
                SELECT
                    event_name, event_time, path, session_id, visitor_id, source,
                    device_type, browser, os, language, referrer,
                    screen_width, screen_height, app_version,
                    metadata, coarse_lat, coarse_lon
                FROM analytics_events
                WHERE event_time >= ?
                ORDER BY event_time DESC
                LIMIT 100000
                """,
                (cutoff.isoformat(),),
            ).fetchall()
    finally:
        connection.close()

    rows.reverse()
    normalized = []

    for row in rows:
        (
            event_name,
            event_time,
            path,
            session_id,
            visitor_id,
            source,
            device_type,
            browser,
            os_name,
            language,
            referrer,
            screen_width,
            screen_height,
            app_version,
            metadata,
            coarse_lat,
            coarse_lon,
        ) = row

        if isinstance(metadata, str):
            try:
                metadata = json.loads(metadata)
            except (TypeError, ValueError):
                metadata = {}
        elif metadata is None:
            metadata = {}

        if hasattr(event_time, "isoformat"):
            event_time = event_time.isoformat()

        normalized.append(
            {
                "event_name": event_name,
                "event_time": str(event_time),
                "path": path or "",
                "session_id": session_id or "",
                "visitor_id": visitor_id or "",
                "source": source or "web",
                "device_type": device_type or "unknown",
                "browser": browser or "unknown",
                "os": os_name or "unknown",
                "language": language or "unknown",
                "referrer": referrer or "",
                "screen_width": screen_width,
                "screen_height": screen_height,
                "app_version": app_version or "",
                "metadata": metadata if isinstance(metadata, dict) else {},
                "coarse_lat": coarse_lat,
                "coarse_lon": coarse_lon,
            }
        )

    return normalized


def _parse_time(value):
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None

    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)

    return parsed.astimezone(timezone.utc)


def _daily_platform_usage(days=30, now=None):
    """Exact calendar-day counts, independent of the rolling dashboard window."""
    now = now or datetime.now(timezone.utc)
    today = now.astimezone(INDIA_TIMEZONE).date()
    first_day = today - timedelta(days=days - 1)
    start = datetime.combine(first_day, datetime.min.time(), tzinfo=INDIA_TIMEZONE).astimezone(timezone.utc)
    _init_db()
    connection = _connect()
    # Count stable native IDs only: the embedded Fleet Map can have its own
    # WebView visitor ID. Native fleet_map_opened already records the visit.
    counts = """
        count(DISTINCT CASE WHEN source IN ('web', 'installed_app')
            THEN NULLIF(trim(visitor_id), '') END),
        count(DISTINCT CASE WHEN source = 'android'
            AND path IN ('/mobile', '/mobile/fleet')
            THEN NULLIF(trim(visitor_id), '') END)
    """
    eligible = """
        AND event_name NOT IN ('location_demand', 'search_area_demand')
        AND NULLIF(trim(visitor_id), '') IS NOT NULL
    """
    try:
        if DATABASE_URL:
            with connection.cursor() as cursor:
                cursor.execute(
                    f"""SELECT (event_time AT TIME ZONE 'Asia/Kolkata')::date AS day, {counts}
                        FROM analytics_events
                        WHERE event_time >= %s AND event_time <= %s {eligible}
                        GROUP BY 1 ORDER BY 1""",
                    (start, now),
                )
                result = cursor.fetchall()
        else:
            result = connection.execute(
                f"""SELECT date(event_time, '+330 minutes') AS day, {counts}
                    FROM analytics_events
                    WHERE julianday(event_time) >= julianday(?)
                      AND julianday(event_time) <= julianday(?) {eligible}
                    GROUP BY 1 ORDER BY 1""",
                (start.isoformat(), now.isoformat()),
            ).fetchall()
    finally:
        connection.close()

    counts_by_day = {str(day): (int(web), int(android)) for day, web, android in result}
    history = []
    for offset in range(days):
        day = (today - timedelta(days=offset)).isoformat()
        web, android = counts_by_day.get(day, (0, 0))
        history.append({"date": day, "website": web, "android": android})
    return {"timezone": "Asia/Kolkata", "as_of": now.isoformat(), "days": history}


def _traffic_series(rows, days=30, hours=None):
    now = datetime.now(timezone.utc)
    span = timedelta(hours=hours) if hours is not None else timedelta(days=days)
    cutoff = now - span

    if hours is not None:
        bucket_count = hours
        step = timedelta(hours=1)
        granularity = "hour"
        starts = [cutoff + step * index for index in range(bucket_count)]
        labels = [
            value.astimezone(INDIA_TIMEZONE).strftime("%H:%M")
            for value in starts
        ]
    elif days > 60:
        bucket_count = (days + 6) // 7
        step = timedelta(days=7)
        granularity = "week"
        starts = [cutoff + step * index for index in range(bucket_count)]
        labels = [value.astimezone(INDIA_TIMEZONE).strftime("%d %b") for value in starts]
    else:
        bucket_count = days
        step = timedelta(days=1)
        granularity = "day"
        starts = [cutoff + step * index for index in range(bucket_count)]
        labels = [value.astimezone(INDIA_TIMEZONE).strftime("%d %b") for value in starts]

    buckets = [
        {
            "events": 0,
            "visitors": set(),
            "sessions": set(),
            "views": 0,
            "refreshes": 0,
            "selections": 0,
        }
        for _ in range(bucket_count)
    ]

    for row in rows:
        parsed = _parse_time(row["event_time"])
        if not parsed or parsed < cutoff or parsed > now:
            continue
        local_time = parsed.astimezone(INDIA_TIMEZONE)
        if granularity == "hour":
            index = int((parsed - starts[0].astimezone(timezone.utc)).total_seconds() // step.total_seconds())
        else:
            index = int((parsed - cutoff).total_seconds() // step.total_seconds())
        if index < 0 or index >= bucket_count:
            continue

        bucket = buckets[index]
        bucket["events"] += 1
        visitor = row["visitor_id"] or ("legacy-" + row["session_id"] if row["session_id"] else "")
        if visitor:
            bucket["visitors"].add(visitor)
        if row["session_id"]:
            bucket["sessions"].add(row["session_id"])
        if row["event_name"] in {"page_view", "app_open"}:
            bucket["views"] += 1
        if row["event_name"] == "refresh":
            bucket["refreshes"] += 1
        if row["event_name"] == "bus_selected":
            bucket["selections"] += 1

    return [
        {
            "date": starts[index].astimezone(INDIA_TIMEZONE).date().isoformat(),
            "label": labels[index],
            "events": values["events"],
            "visitors": len(values["visitors"]),
            "sessions": len(values["sessions"]),
            "views": values["views"],
            "refreshes": values["refreshes"],
            "selections": values["selections"],
        }
        for index, values in enumerate(buckets)
    ]


def _hourly_counts(rows):
    buckets = {
        hour: {
            "events": 0,
            "visitors": set(),
        }
        for hour in range(24)
    }

    for row in rows:
        parsed = _parse_time(row["event_time"])
        if not parsed:
            continue

        bucket = buckets[parsed.astimezone(INDIA_TIMEZONE).hour]
        bucket["events"] += 1
        visitor = row["visitor_id"] or ("legacy-" + row["session_id"] if row["session_id"] else "")
        if visitor:
            bucket["visitors"].add(visitor)

    return [
        {
            "hour": hour,
            "label": f"{hour:02d}:00",
            "events": values["events"],
            "visitors": len(values["visitors"]),
        }
        for hour, values in buckets.items()
    ]


def _distribution(rows, key, limit=12):
    counts = Counter()
    visitors = defaultdict(set)

    for row in rows:
        value = str(row.get(key) or "unknown")
        counts[value] += 1
        visitor = row.get("visitor_id") or ("legacy-" + row.get("session_id", "") if row.get("session_id") else "")
        if visitor:
            visitors[value].add(visitor)

    return [
        {
            "name": name,
            "count": count,
            "visitors": len(visitors[name]),
        }
        for name, count in counts.most_common(limit)
    ]



def _read_mobile_install_rows():
    _init_db()
    connection = _connect()

    try:
        query = """
            SELECT event_time, visitor_id, app_version, metadata, coarse_lat, coarse_lon
            FROM analytics_events
            WHERE event_name = 'first_open' AND source = 'android'
            ORDER BY event_time DESC
            LIMIT 100000
        """
        if DATABASE_URL:
            with connection.cursor() as cursor:
                cursor.execute(query)
                rows = cursor.fetchall()
        else:
            rows = connection.execute(query).fetchall()
    finally:
        connection.close()

    normalized = []
    for event_time, visitor_id, app_version, metadata, coarse_lat, coarse_lon in rows:
        if isinstance(metadata, str):
            try:
                metadata = json.loads(metadata)
            except (TypeError, ValueError):
                metadata = {}
        if not isinstance(metadata, dict):
            metadata = {}
        if hasattr(event_time, "isoformat"):
            event_time = event_time.isoformat()
        normalized.append({
            "event_time": str(event_time),
            "visitor_id": visitor_id or "",
            "app_version": app_version or "",
            "metadata": metadata,
            "coarse_lat": coarse_lat,
            "coarse_lon": coarse_lon,
        })
    return normalized


def _mobile_distribution(rows, field):
    installations = defaultdict(set)
    for row in rows:
        visitor_id = row.get("visitor_id")
        if not visitor_id:
            continue
        metadata = row.get("metadata") or {}
        value = str(metadata.get(field) or "Unknown").strip()[:100] or "Unknown"
        installations[value].add(visitor_id)
    return [
        {"name": name, "count": len(visitor_ids)}
        for name, visitor_ids in sorted(
            installations.items(),
            key=lambda item: len(item[1]),
            reverse=True,
        )[:25]
    ]


# Curated exact model-code aliases; no fuzzy matching or external lookups of visitor data.
# Sources: vendor support pages and MobileModels regional device lists.
_PHONE_MODEL_NAMES = {
    "TECNO CG7": "TECNO Camon 17P", "CG7": "TECNO Camon 17P", "TECNO-CG7": "TECNO Camon 17P",
    "CG7N": "TECNO Camon 17P", "TECNO CG7N": "TECNO Camon 17P", "TECNO-CG7N": "TECNO Camon 17P",
    "RMX3853": "realme GT 6T",
    "ONEPLUS8PRO": "OnePlus 8 Pro", "ONEPLUS 8 PRO": "OnePlus 8 Pro",
    "PIXEL 2": "Google Pixel 2", "GOOGLE PIXEL 2": "Google Pixel 2",
    "SM-M146B": "Samsung Galaxy M14 5G", "SM-A146B": "Samsung Galaxy A14 5G",
    "SM-M325F": "Samsung Galaxy M32", "SM-M346B": "Samsung Galaxy M34 5G",
    "SM-S711B": "Samsung Galaxy S23 FE", "SM-S931B": "Samsung Galaxy S25",
    "EB2101": "OnePlus Nord CE 5G", "IV2201": "OnePlus Nord CE 2 5G",
    "LE2111": "OnePlus 9", "CPH2729": "OPPO K13 5G",
    "V2153": "vivo T1 44W", "V2168": "vivo T1 44W", "23124RN87I": "Redmi 13C 5G",
    "M2103K19I": "Redmi Note 10T 5G",
    "INFINIX X6871": "Infinix GT 20 Pro", "X6871": "Infinix GT 20 Pro",
    "MOTOROLA EDGE 70 FUSION": "Motorola Edge 70 Fusion",
    "MOTOROLA EDGE 50 NEO": "Motorola Edge 50 Neo",
    "MOTO G45 5G": "Motorola Moto G45 5G",
    "MOTO G34 5G": "Motorola Moto G34 5G",
}


def _phone_model_name(code):
    raw = str(code or "").strip()[:100]
    key = " ".join(raw.upper().split())
    if key.endswith("/DS"):
        key = key[:-3]
    return _PHONE_MODEL_NAMES.get(key, raw or "Unknown model")


def _read_native_model_activity():
    """All-time native activity aggregated by installation, not individual events."""
    _init_db()
    connection = _connect()
    query = """
        SELECT visitor_id, MAX(event_time) FROM analytics_events
        WHERE source = 'android' AND path IN ('/mobile', '/mobile/fleet')
          AND event_name NOT IN ('location_demand', 'search_area_demand')
          AND visitor_id IS NOT NULL AND visitor_id <> ''
        GROUP BY visitor_id
    """
    if not DATABASE_URL:
        # SQLite timestamps may use different offsets: compare actual instants.
        query = query.replace("MAX(event_time)", "strftime('%Y-%m-%dT%H:%M:%fZ', MAX(julianday(event_time)))")
    try:
        if DATABASE_URL:
            with connection.cursor() as cursor:
                cursor.execute(query)
                return cursor.fetchall()
        return connection.execute(query).fetchall()
    finally:
        connection.close()


def _read_native_model_profiles(now=None):
    """Latest nonblank model and running app version independently per installation."""
    now = now or datetime.now(timezone.utc)
    _init_db()
    connection = _connect()
    model = "metadata->>'device_model'" if DATABASE_URL else "json_extract(metadata, '$.device_model')"
    stamp = "event_time" if DATABASE_URL else "julianday(event_time)"
    bound = "%s" if DATABASE_URL else "julianday(?)"
    query = f"""
        WITH native AS (
            SELECT id, visitor_id, {stamp} AS stamp,
                   NULLIF(trim({model}), '') AS model,
                   NULLIF(trim(app_version), '') AS version
            FROM analytics_events
            WHERE source = 'android' AND path IN ('/mobile', '/mobile/fleet')
              AND event_name NOT IN ('location_demand', 'search_area_demand')
              AND visitor_id IS NOT NULL AND trim(visitor_id) <> ''
              AND {stamp} <= {bound}
        ), ranked AS (
            SELECT visitor_id, model, version,
                ROW_NUMBER() OVER (PARTITION BY visitor_id ORDER BY CASE WHEN model IS NULL THEN 1 ELSE 0 END, stamp DESC, id DESC) AS model_rank,
                ROW_NUMBER() OVER (PARTITION BY visitor_id ORDER BY CASE WHEN version IS NULL THEN 1 ELSE 0 END, stamp DESC, id DESC) AS version_rank
            FROM native
        )
        SELECT visitor_id,
            MAX(CASE WHEN model_rank = 1 THEN model END),
            MAX(CASE WHEN version_rank = 1 THEN version END)
        FROM ranked GROUP BY visitor_id
    """
    try:
        if DATABASE_URL:
            with connection.cursor() as cursor:
                cursor.execute(query, (now,))
                rows = cursor.fetchall()
        else:
            rows = connection.execute(query, (now.isoformat(),)).fetchall()
        return {visitor: (model or "", version or "") for visitor, model, version in rows}
    finally:
        connection.close()


def _phone_model_stats(first_opens, activity, days=30, hours=None, now=None, profiles=None):
    now = now or datetime.now(timezone.utc)
    cutoff = now - (timedelta(hours=hours) if hours is not None else timedelta(days=days))
    # One installation belongs to its latest known model. Never count it twice.
    by_id = {}
    for row in sorted(first_opens, key=lambda r: _parse_time(r.get("event_time")) or datetime.min.replace(tzinfo=timezone.utc), reverse=True):
        visitor = row.get("visitor_id")
        code = str((row.get("metadata") or {}).get("device_model") or "").strip()[:100]
        if visitor and (visitor not in by_id or not by_id[visitor][0]):
            by_id[visitor] = (code, True)
    profiles = profiles or {}
    first_versions = {}
    for row in sorted(first_opens, key=lambda r: _parse_time(r.get("event_time")) or datetime.min.replace(tzinfo=timezone.utc), reverse=True):
        visitor = row.get("visitor_id")
        version = str(row.get("app_version") or "").strip()
        if visitor and version and visitor not in first_versions:
            first_versions[visitor] = version
    for visitor, (code, _) in profiles.items():
        previous, first_open = by_id.get(visitor, ("", False))
        by_id[visitor] = (str(code or previous).strip()[:100], first_open)
    groups = {}
    def group(code):
        name = _phone_model_name(code)
        key = name.casefold()
        if key not in groups:
            groups[key] = {"name": name, "codes": set(), "count": 0, "active_users": 0, "last_active_at": None, "versions": Counter()}
        g = groups[key]
        if code:
            g["codes"].add(code)
        return g
    last_seen = {}
    for visitor, timestamp in activity:
        last = _parse_time(timestamp)
        if visitor and last and last <= now and (visitor not in last_seen or last > last_seen[visitor]):
            last_seen[visitor] = last
    for visitor in set(by_id) | set(last_seen):
        code, first_open = by_id.get(visitor, ("", False))
        g = group(code)
        g["count"] += 1
        version = str(profiles.get(visitor, ("", ""))[1] or first_versions.get(visitor) or "").strip()[:40]
        g["versions"][version or "Unknown"] += 1
        last = last_seen.get(visitor)
        if last:
            if last >= cutoff:
                g["active_users"] += 1
            if g["last_active_at"] is None or last > g["last_active_at"]:
                g["last_active_at"] = last
    result = []
    for g in groups.values():
        g["codes"] = sorted(g["codes"], key=str.casefold)
        g["versions"] = [{"version": name, "count": count} for name, count in sorted(g["versions"].items(), key=lambda pair: (-pair[1], pair[0]))]
        if g["last_active_at"]:
            g["last_active_at"] = g["last_active_at"].isoformat()
        result.append(g)
    return sorted(result, key=lambda g: (-g["count"], -g["active_users"], g["name"].casefold()))


def _installation_evidence(first_opens, activity, profiles=None):
    """Count recorded native installation IDs, not physical devices or downloads."""
    first_ids = {str(r["visitor_id"]).strip() for r in first_opens if r.get("visitor_id") and str(r["visitor_id"]).strip()}
    native_ids = {str(v).strip() for v, _ in activity if v and str(v).strip()}
    modeled_ids = {str(r["visitor_id"]).strip() for r in first_opens
                   if r.get("visitor_id") and str(r["visitor_id"]).strip()
                   and str((r.get("metadata") or {}).get("device_model") or "").strip()}
    modeled_ids.update(v for v, (code, _) in (profiles or {}).items() if code and v in native_ids)
    return {"activity_only_installations": len(native_ids - first_ids),
            "observed_installations_all_time": len(first_ids | native_ids),
            "model_reported_installations_all_time": len(modeled_ids)}


def installation_activity_summary(first_opens, activity, now=None):
    now = now or datetime.now(timezone.utc)
    today = now.astimezone(INDIA_TIMEZONE).replace(hour=0, minute=0, second=0, microsecond=0)
    last_seen = {}
    first_seen = {}
    for row in first_opens:
        visitor = str(row.get("visitor_id") or "").strip()
        stamp = _parse_time(row.get("event_time"))
        if visitor and stamp and stamp <= now and (visitor not in first_seen or stamp < first_seen[visitor]):
            first_seen[visitor] = stamp
    for visitor, raw_time in activity:
        stamp = _parse_time(raw_time)
        if visitor and stamp and stamp <= now and (visitor not in last_seen or stamp > last_seen[visitor]):
            last_seen[visitor] = stamp
    for visitor, stamp in first_seen.items():
        if visitor not in last_seen or stamp > last_seen[visitor]:
            last_seen[visitor] = stamp
    return {
        "daily_active_installations": sum(stamp >= today for stamp in last_seen.values()),
        "monthly_active_installations": sum(stamp >= now - timedelta(days=30) for stamp in last_seen.values()),
        "recently_active_installations": sum(stamp >= now - timedelta(minutes=5) for stamp in last_seen.values()),
        "new_installations_today": sum(stamp >= today for stamp in first_seen.values()),
        "activity_as_of": now.isoformat(),
        "online_window_minutes": 5,
    }


def _distribution_activity(rows):
    # Latest known build channel per installation in the selected period.
    by_id = {}
    for row in sorted(rows, key=lambda r: _parse_time(r.get("event_time")) or datetime.min.replace(tzinfo=timezone.utc), reverse=True):
        visitor = str(row.get("visitor_id") or "").strip()
        if not visitor or visitor in by_id:
            continue
        channel = (row.get("metadata") or {}).get("distribution_channel")
        by_id[visitor] = channel if channel in ("website", "phonepe", "play") else "unknown"
    counts = Counter(by_id.values())
    return [{"name": label, "count": counts[key]} for key,label in (("website","Website APK build"),("phonepe","PhonePe build"),("play","Play Store build"),("unknown","Earlier / unknown build"))]


def ride_quality(rows, now=None):
    """Metrics are limited to the selected, bounded Android event window."""
    today = (now or datetime.now(timezone.utc)).astimezone(INDIA_TIMEZONE).date()
    opened, seen, routes, outcomes, entries = {}, defaultdict(set), Counter(), Counter(), Counter()
    startup, nearby, errors, trip = [], [], [], []
    failures = stale = total = 0
    def valid(value, limit=300000):
        return type(value) is int and 0 <= value <= limit
    for row in rows:
        event = row.get('event_name')
        m = row.get('metadata') or {}
        visitor = row.get('visitor_id')
        stamp = _parse_time(row.get('event_time'))
        if visitor and stamp:
            day = stamp.astimezone(INDIA_TIMEZONE).date()
            seen[visitor].add(day)
            if event == 'first_open':
                opened[visitor] = min(day, opened.get(visitor, day))
        if event == 'app_open' and valid(m.get('startup_ms')):
            startup.append(m['startup_ms'])
        elif event == 'nearby_performance' and valid(m.get('latency_ms')) and type(m.get('ok')) is bool:
            nearby.append(m['latency_ms'])
            failures += int(not m['ok'])
            if m['ok'] and valid(m.get('total'), 1000) and valid(m.get('stale'), m['total']):
                stale += m['stale']
                total += m['total']
        elif event == 'arrival_error' and valid(m.get('absolute_seconds'), 86400):
            errors.append(m['absolute_seconds'])
        elif event == 'trip_search':
            outcome = m.get('outcome')
            if outcome not in ('no_route','no_bus','api_error','unavailable','offline','matched'):
                continue
            outcomes[outcome] += 1
            if outcome in ('matched','no_bus','api_error') and valid(m.get('latency_ms')):
                trip.append(m['latency_ms'])
            for name in set(str(m.get('routes') or '')[:500].split('|')[:12]):
                if 0 < len(name) <= 48 and all(c.isalnum() or c in ' ._-' for c in name):
                    routes[name] += 1
        elif event == 'bus_follow_toggled' and m.get('following') is True and m.get('entry') in ('map','card','planner'):
            entries[m['entry']] += 1

    def retention(n):
        targets = {v: day + timedelta(days=n) for v,day in opened.items() if day + timedelta(days=n) < today}
        return {'eligible':len(targets),'returned':sum(day in seen[v] for v,day in targets.items())}

    def p95(values):
        return sorted(values)[(95*len(values)-1)//100] if values else None

    def top(counter):
        return [{'name':key,'count':value} for key,value in counter.most_common(15)]

    return dict(searches=sum(outcomes.values()), outcomes=top(outcomes), routes=top(routes), tracking=top(entries),
                day1=retention(1), day7=retention(7), startup_p95=p95(startup), startup_n=len(startup),
                nearby_p95=p95(nearby), nearby_n=len(nearby), api_failures=failures,
                planner_p95=p95(trip), planner_n=len(trip), stale=stale, fixes=total,
                eta_n=len(errors), eta_mae=round(sum(errors)/len(errors)) if errors else None)


def notification_counts(rows):
    # _read_rows returns oldest first. A status change replaces the previous state.
    latest = {}
    states = ("allowed", "denied", "later", "revoked", "unasked")
    for row in rows:
        visitor = row.get("visitor_id")
        status = (row.get("metadata") or {}).get("permission_status")
        if visitor and status in states:
            latest[visitor] = status
    counts = Counter(latest.values())
    return {status: counts[status] for status in states}


def mobile_dashboard(days=30, hours=None):
    activity_rows = [
        row for row in _read_rows(days=days, hours=hours)
        if str(row.get("source") or "").strip().lower() == "android" and row.get("path") in {"/mobile", "/mobile/fleet"} and row.get("event_name") not in {"location_demand", "search_area_demand"}
    ]
    first_opens = _read_mobile_install_rows()
    native_activity = _read_native_model_activity()
    native_profiles = _read_native_model_profiles()
    installation_evidence = _installation_evidence(first_opens, native_activity, native_profiles)
    install_ids = {row["visitor_id"] for row in first_opens if row["visitor_id"]}
    active_install_ids = {row["visitor_id"] for row in activity_rows if row["visitor_id"]}
    active_sessions = {row["session_id"] for row in activity_rows if row["session_id"]}
    event_counts = Counter(row["event_name"] for row in activity_rows)
    period_install_ids = {
        row["visitor_id"]
        for row in activity_rows
        if row.get("event_name") == "first_open" and row.get("visitor_id")
    }

    device_rows = []
    seen_device_rows = set()
    for row in first_opens:
        visitor_id = row.get("visitor_id")
        metadata = row.get("metadata") or {}
        if not visitor_id:
            continue
        key = (
            visitor_id,
            metadata.get("device_brand"),
            metadata.get("device_manufacturer"),
            metadata.get("device_model"),
            metadata.get("android_version"),
            row.get("app_version"),
        )
        if key in seen_device_rows:
            continue
        seen_device_rows.add(key)
        device_rows.append({
            "visitor_id": visitor_id,
            "app_version": row.get("app_version") or "",
            "metadata": metadata,
        })

    install_area_visitors = defaultdict(set)
    for row in first_opens:
        if not row.get("visitor_id") or row.get("coarse_lat") is None or row.get("coarse_lon") is None:
            continue
        cell = (round(float(row["coarse_lat"]), 2), round(float(row["coarse_lon"]), 2))
        install_area_visitors[cell].add(row["visitor_id"])

    install_areas = [
        {
            "latitude": latitude,
            "longitude": longitude,
            "count": len(visitor_ids),
            "name": "Approximate first-open area",
        }
        for (latitude, longitude), visitor_ids in sorted(
            install_area_visitors.items(),
            key=lambda item: len(item[1]),
            reverse=True,
        )
        if len(visitor_ids) >= 3
    ]

    installs_with_area = len({
        row["visitor_id"] for row in first_opens
        if row.get("visitor_id") and row.get("coarse_lat") is not None and row.get("coarse_lon") is not None
    })
    period_label = f"Last {hours} hours" if hours is not None else f"Last {days} days"

    return {
        "storage": storage_mode(),
        "period_label": period_label,
        "window_hours": hours,
        "window_days": days if hours is None else None,
        "notification_permissions": notification_counts(activity_rows),
        "ride_quality": ride_quality(activity_rows),
        "tracked_first_opens_all_time": len(install_ids),
        **installation_evidence,
        **installation_activity_summary(first_opens, native_activity),
        "tracked_first_opens_in_window": len(period_install_ids),
        "active_installations": len(active_install_ids),
        "active_sessions": len(active_sessions),
        "app_opens": event_counts["app_open"],
        "first_opens_in_window": event_counts["first_open"],
        "feature_events": sum(
            count for name, count in event_counts.items()
            if name not in {"app_open", "first_open", "app_heartbeat", "nearby_performance", "arrival_error"}
        ),
        "total_events": len(activity_rows),
        "daily": _traffic_series(activity_rows, days=days, hours=hours),
        "brands": _mobile_distribution(device_rows, "device_brand"),
        "manufacturers": _mobile_distribution(device_rows, "device_manufacturer"),
        "models": _phone_model_stats(first_opens, native_activity, days=days, hours=hours, profiles=native_profiles),
        "distribution_builds": _distribution_activity(activity_rows),
        "android_versions": _mobile_distribution(device_rows, "android_version"),
        "app_versions": [
            {"name": name, "count": len(visitors)}
            for name, visitors in sorted(
                _group_mobile_versions(active_install_ids, native_profiles).items(),
                key=lambda item: len(item[1]),
                reverse=True,
            )[:20]
        ],
        "event_breakdown": [
            {"name": name, "count": count}
            for name, count in event_counts.most_common(20)
        ],
        "install_areas": install_areas[:100],
        "tracked_installs_with_area": installs_with_area,
        "install_events_seen": len(first_opens),
        "tracking_note": "Observed installation IDs are not unique phones or exact store installs. APK downloads alone do not register here. Version 2.1.16 only reports usage when sharing is enabled. Updates keep the same installation ID. Version counts use the latest report per active ID. Recent activity estimates use the last five minutes, daily activity uses IST and monthly activity is rolling 30 days. Historical first-open areas are IP estimates only.",
    }


def _group_mobile_versions(active_ids, profiles):
    """Count each active installation once using its latest reported version."""
    grouped = defaultdict(set)
    for visitor in active_ids:
        version = profiles.get(visitor, ("", ""))[1]
        grouped[version or "Unknown"].add(visitor)
    return grouped


def audience_download_summary(days=30, hours=None, now=None):
    """Count stable platform IDs and tracked APK-link clicks, without reading raw rows."""
    now = now or datetime.now(timezone.utc)
    cutoff = now - (timedelta(hours=hours) if hours is not None else timedelta(days=days))
    _init_db()
    connection = _connect()
    marker = "%s" if DATABASE_URL else "?"
    time_expr = "event_time" if DATABASE_URL else "julianday(event_time)"
    bound = marker if DATABASE_URL else f"julianday({marker})"
    start = cutoff if DATABASE_URL else cutoff.isoformat()
    end = now if DATABASE_URL else now.isoformat()
    query = f"""
        SELECT
            count(DISTINCT CASE WHEN source IN ('web','installed_app')
                THEN NULLIF(trim(visitor_id),'') END),
            count(DISTINCT CASE WHEN source = 'android' AND path IN ('/mobile','/mobile/fleet')
                THEN NULLIF(trim(visitor_id),'') END),
            count(CASE WHEN event_name = 'apk_download_clicked' THEN 1 END),
            count(DISTINCT CASE WHEN event_name = 'apk_download_clicked'
                THEN NULLIF(trim(visitor_id),'') END)
        FROM analytics_events
        WHERE {time_expr} >= {bound} AND {time_expr} <= {bound}
          AND event_name NOT IN ('location_demand','search_area_demand')
    """
    requests_query = f"""SELECT count(*) FROM analytics_events WHERE event_name = 'apk_download_requested' AND {time_expr} <= {bound}"""
    history = f"""SELECT count(*), min(event_time), count(DISTINCT NULLIF(trim(visitor_id),'')) FROM analytics_events
        WHERE event_name = 'apk_download_clicked' AND {time_expr} <= {bound}"""
    version_expr = "metadata->>'app_version'" if DATABASE_URL else "json_extract(metadata, '$.app_version')"
    versions_query = f"""SELECT COALESCE(NULLIF({version_expr}, ''), 'unknown'),
        count(*), count(DISTINCT NULLIF(trim(visitor_id),''))
        FROM analytics_events WHERE event_name = 'apk_download_clicked' AND {time_expr} <= {bound}
        GROUP BY 1 ORDER BY 2 DESC LIMIT 30"""
    try:
        if DATABASE_URL:
            with connection.cursor() as cursor:
                cursor.execute(query, (start, end))
                values = cursor.fetchone()
                cursor.execute(history, (end,))
                total, first, unique_total = cursor.fetchone()
                cursor.execute(versions_query, (end,))
                versions = cursor.fetchall()
                cursor.execute(requests_query, (end,))
                handoffs = cursor.fetchone()[0]
        else:
            values = connection.execute(query, (start, end)).fetchone()
            total, first, unique_total = connection.execute(history, (end,)).fetchone()
            versions = connection.execute(versions_query, (end,)).fetchall()
            handoffs = connection.execute(requests_query, (end,)).fetchone()[0]
    finally:
        connection.close()
    return {
        "website_active": int(values[0]),
        "android_active": int(values[1]),
        "apk_download_clicks": int(values[2]),
        "unique_download_visitors": int(values[3]),
        "apk_download_clicks_all_time": int(total),
        "apk_download_handoffs_all_time": int(handoffs),
        "unique_download_visitors_all_time": int(unique_total),
        "download_versions": [{"version": version, "clicks": int(clicks), "unique_visitors": int(unique)} for version, clicks, unique in versions],
        "first_download_event_at": first.isoformat() if hasattr(first, "isoformat") else first,
        "as_of": now.isoformat(),
        "download_measurement": "tracked_link_clicks_not_completed_downloads",
    }


PUBLIC_PAGES = {
    "/nearby.html": "Nearby Buses",
    "/simple.html": "Simple Mode",
    "/embedded.html": "Embedded tracker",
    "/fleet.html": "Fleet Map",
    "/support.html": "Support",
    "/reports.html": "Reports & Feedback",
    "/community.html": "Community",
    "/android-update.html": "Android update",
    "/about.html": "About",
    "/contact.html": "Contact",
    "/privacy.html": "Privacy",
    "/terms.html": "Terms & Conditions",
    "/cookies.html": "Cookies",
    "/data-sources.html": "Data sources",
    "/accessibility.html": "Accessibility",
    "/delivery-policy.html": "Service delivery",
    "/refund-policy.html": "Refund & cancellation",
    "/maintenance.html": "Maintenance",
    "/sleep.html": "Sleep mode",
}


def _public_page(path):
    path = (path or "").split("?", 1)[0].split("#", 1)[0].rstrip("/")
    if path in ("", "/index", "/index.html"):
        return "/nearby.html"
    return path if path.endswith(".html") else path + ".html"


def _page_activity(rows):
    """Count page displays independently of other interactions and native opens."""
    views = Counter()
    visitors = defaultdict(set)
    for row in rows:
        if not row.get("path"):
            continue
        if row["event_name"] != "page_view" and not (
            row["event_name"] == "app_open" and row.get("source") == "installed_app"
        ):
            continue
        path = _public_page(row["path"])
        if path not in PUBLIC_PAGES:
            continue
        views[path] += 1
        visitor = (row.get("visitor_id") or "").strip()
        if visitor:
            visitors[path].add(visitor)
    return [
        {"path": path, "name": PUBLIC_PAGES[path], "views": views[path],
         "visitors": len(visitors[path])}
        for path in sorted(PUBLIC_PAGES, key=lambda p: (-views[p], PUBLIC_PAGES[p]))
    ]


def _platform_event_activity(rows, limit=200):
    """Independent recent limits prevent a busy platform starving another."""
    counts = {key: Counter() for key in ("web", "android", "installed_app", "other")}
    recent = {key: [] for key in counts}
    for row in reversed(rows):
        source = str(row.get("source") or "").strip().lower()
        key = source if source in counts else "other"
        counts[key][row["event_name"]] += 1
        if len(recent[key]) >= limit:
            continue
        metadata = row.get("metadata") or {}
        recent[key].append({
            "event": row["event_name"], "time": row["event_time"],
            "source": source or "unknown", "device": row.get("device_type"),
            "path": row.get("path"), "app_version": row.get("app_version"),
            "page_name": PUBLIC_PAGES.get(_public_page(row["path"])) if row.get("path") else None,
            "bus_id": str(metadata.get("bus_id", ""))[:80],
        })
    return {
        "recent_events_by_platform": recent,
        "event_breakdown_by_platform": {
            key: [{"event": name, "count": count} for name, count in counter.most_common()]
            for key, counter in counts.items()
        },
        "recent_events_per_platform_limit": limit,
    }


def dashboard(days=30, hours=None):
    rows = _read_rows(days=days, hours=hours)
    page_window_capped = len(rows) >= 100000
    demand = demand_cells_by_platform(rows)
    search_demand = search_cells_by_platform(rows)
    rows = [row for row in rows if row["event_name"] not in {"location_demand", "search_area_demand"}]
    period_label = f"Last {hours} hours" if hours is not None else f"Last {days} days"
    latest_event_at = rows[-1]["event_time"] if rows else None
    series_granularity = "hour" if hours is not None else "week" if days > 60 else "day"

    event_counts = Counter(row["event_name"] for row in rows)
    sessions = {row["session_id"] for row in rows if row["session_id"]}

    visitor_keys = set()
    visitor_days = defaultdict(set)

    for row in rows:
        visitor = row["visitor_id"] or ("legacy-" + row["session_id"] if row["session_id"] else "")
        if not visitor:
            continue
        visitor_keys.add(visitor)
        parsed = _parse_time(row["event_time"])
        if parsed:
            visitor_days[visitor].add(parsed.astimezone(INDIA_TIMEZONE).date().isoformat())

    returning_visitors = sum(1 for days_seen in visitor_days.values() if len(days_seen) >= 2)

    sessions_rows = defaultdict(list)
    for row in rows:
        if row["session_id"]:
            sessions_rows[row["session_id"]].append(row)

    durations = []
    bounce_sessions = 0

    for session_rows in sessions_rows.values():
        times = [_parse_time(row["event_time"]) for row in session_rows]
        times = [value for value in times if value]
        if len(times) > 1:
            duration = (max(times) - min(times)).total_seconds() / 60
            durations.append(min(duration, 60))
        if len(session_rows) <= 1:
            bounce_sessions += 1

    average_session_minutes = round(sum(durations) / len(durations), 2) if durations else 0
    bounce_rate = round(bounce_sessions / len(sessions), 3) if sessions else 0
    engaged_sessions = sum(1 for items in sessions_rows.values() if len(items) >= 2)
    average_events_per_session = round(len(rows) / len(sessions), 2) if sessions else 0

    platform_data = {}
    known_sources = ["web", "installed_app", "android", "ios", "unknown"]

    def normalized_source(row):
        value = str(row.get("source") or "web").strip().lower()
        return value if value in known_sources[:-1] else "unknown"

    for source in known_sources:
        platform_rows = [
            row for row in rows if normalized_source(row) == source
            and (source != "android" or row.get("path") in {"/mobile", "/mobile/fleet"})
        ]
        platform_visitors = set()
        platform_sessions = set()
        for row in platform_rows:
            visitor = row["visitor_id"] or ("legacy-" + row["session_id"] if row["session_id"] else "")
            if visitor:
                platform_visitors.add(visitor)
            if row["session_id"]:
                platform_sessions.add(row["session_id"])
        platform_data[source] = {
            "visitors": len(platform_visitors),
            "sessions": len(platform_sessions),
            "views": sum(1 for row in platform_rows if row["event_name"] == "page_view" or row["event_name"] == "app_open"),
            "events": len(platform_rows),
            "selections": sum(1 for row in platform_rows if row["event_name"] == "bus_selected"),
            "app_opens": sum(1 for row in platform_rows if row["event_name"] == "app_open"),
        }

    total_platform_visitors = sum(item["visitors"] for item in platform_data.values() if item["visitors"])
    platforms = []

    for name, item in platform_data.items():
        item["name"] = name
        item["visitor_share"] = round(item["visitors"] / total_platform_visitors, 3) if total_platform_visitors else 0
        platforms.append(item)

    bus_counts = Counter()
    shared_buses = Counter()
    path_counts = Counter()
    referrer_counts = Counter()

    for row in rows:
        path = row["path"]
        if path:
            path_counts[path] += 1

        if row["referrer"]:
            referrer_counts[row["referrer"]] += 1

        metadata = row["metadata"]

        if row["event_name"] == "bus_selected" and metadata.get("bus_id"):
            bus_counts[str(metadata["bus_id"])] += 1

        if row["event_name"] == "bus_shared" and metadata.get("bus_id"):
            shared_buses[str(metadata["bus_id"])] += 1

    location_visitors = defaultdict(set)

    for row in rows:
        if row["event_name"] != "location_shared":
            continue

        if row["coarse_lat"] is None or row["coarse_lon"] is None or not row["visitor_id"]:
            continue

        cell = (
            round(float(row["coarse_lat"]), 2),
            round(float(row["coarse_lon"]), 2),
        )
        location_visitors[cell].add(row["visitor_id"])

    location_cells = Counter({
        cell: len(visitors)
        for cell, visitors in location_visitors.items()
    })

    safe_locations = [
        {
            "latitude": latitude,
            "longitude": longitude,
            "shares": count,
        }
        for (latitude, longitude), count in sorted(
            location_cells.items(),
            key=lambda item: item[1],
            reverse=True,
        )
        if count >= 3
    ]

    recent = []

    for row in reversed(rows[-100:]):
        metadata = row["metadata"]
        recent.append(
            {
                "event": row["event_name"],
                "time": row["event_time"],
                "source": row["source"],
                "device": row["device_type"],
                "path": row["path"],
                "bus_id": str(metadata.get("bus_id", ""))[:80],
            }
        )
        if len(recent) >= 40:
            break

    return {
        "storage": storage_mode(),
        "database_provider": "Supabase" if storage_mode() == "supabase-postgresql" else "PostgreSQL" if storage_mode() == "postgresql" else "Temporary SQLite",
        "period_label": period_label,
        "window_hours": hours,
        "window_days": days if hours is None else None,
        "series_granularity": series_granularity,
        "latest_event_at": latest_event_at,
        "days": days,
        "total_events": len(rows),
        "unique_visitors": len(visitor_keys),
        "daily_platform_usage": _daily_platform_usage(),
        "unique_sessions": len(sessions),
        "returning_visitors": returning_visitors,
        "page_views": event_counts["page_view"] + event_counts["app_open"],
        "browser_page_views": event_counts["page_view"],
        "app_opens": event_counts["app_open"],
        "refreshes": event_counts["refresh"],
        "location_uses": event_counts["location_used"],
        "location_shares": event_counts["location_shared"],
        "bus_selections": event_counts["bus_selected"],
        "bus_shares": event_counts["bus_shared"],
        "feedback_submitted": event_counts["feedback_submitted"],
        "reports_submitted": event_counts["report_submitted"],
        "pwa_installs": event_counts["pwa_install"],
        "average_session_minutes": average_session_minutes,
        "bounce_sessions": bounce_sessions,
        "bounce_rate": bounce_rate,
        "engaged_sessions": engaged_sessions,
        "average_events_per_session": average_events_per_session,
        "visitor_id_coverage": round(
            sum(1 for row in rows if row["visitor_id"]) / len(rows),
            3,
        ) if rows else 0,
        "platforms": platforms,
        "audience_downloads": audience_download_summary(days=days, hours=hours),
        "event_breakdown": [
            {"event": name, "count": count}
            for name, count in event_counts.most_common()
        ],
        "top_buses": [
            {"bus_id": bus_id, "count": count}
            for bus_id, count in bus_counts.most_common(15)
        ],
        "top_shared_buses": [
            {"bus_id": bus_id, "count": count}
            for bus_id, count in shared_buses.most_common(15)
        ],
        "top_search_areas": _top_search_areas(search_demand),
        "top_paths": [
            {"name": path, "count": count}
            for path, count in path_counts.most_common(15)
        ],
        "referrers": [
            {"name": name, "count": count}
            for name, count in referrer_counts.most_common(10)
        ],
        "browsers": _distribution(rows, "browser"),
        "oses": _distribution(rows, "os"),
        "devices": _distribution(rows, "device_type"),
        "languages": _distribution(rows, "language"),
        "app_versions": _distribution(rows, "app_version"),
        "daily": _traffic_series(rows, days=days, hours=hours),
        "hourly": _hourly_counts(rows),
        "location_cells": safe_locations[:100],
        "demand_cells_by_platform": demand,
        "search_cells_by_platform": search_demand,
        "recent_events": recent,
        "page_activity": _page_activity(rows),
        "page_window_capped": page_window_capped,
        **_platform_event_activity(rows),
    }


_verification_slots = threading.BoundedSemaphore(2)


def _verify_hash(encoded, token):
    if not encoded.startswith("$argon2id$") or not isinstance(token, str) or not 1 <= len(token) <= 512:
        return False
    if not _verification_slots.acquire(blocking=False):
        return False
    try:
        from argon2 import PasswordHasher
        from argon2.exceptions import InvalidHashError, VerificationError
        try:
            return PasswordHasher().verify(encoded, token)
        except (InvalidHashError, VerificationError):
            return False
    finally:
        _verification_slots.release()


def verify_admin_token(token):
    encoded = os.getenv("ADMIN_TOKEN_HASH", "")
    if encoded:
        return _verify_hash(encoded, token)
    configured = os.getenv("ADMIN_TOKEN", "")
    return bool(configured and isinstance(token, str) and token.isascii()
                and secrets.compare_digest(configured, token))


def verify_monitor_token(token):
    """Read-only access to aggregate traffic counters only."""
    return _verify_hash(os.getenv("MONITOR_TOKEN_HASH", ""), token)
