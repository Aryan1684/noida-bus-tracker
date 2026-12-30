import copy
import math
import os
import threading
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import requests
import socket
import ssl
from http.client import HTTPResponse
from io import BytesIO

import dns.resolver

from services.direction_service import calculate_bearing, moving_packet_heading
from services.validation_service import is_local_electric_bus
from services.history_config import GPS_HISTORY_SECONDS, LIVE_HISTORY_SECONDS, ROUTE_PREDICTION_SECONDS
from services.gps_timestamp import parse_gps_timestamp
from utils.distance import calculate_distance
from services.stop_continuity import can_keep, position

GPS_API_URL = "https://margdarshi.upsrtcvlt.com/php/getGpsLiveData.php"

_last_good_buses = []
_last_good_at = None
_latest_processed_buses = []
_latest_processed_at = None
_latest_raw_electric_buses = []
_latest_raw_electric_at = None
_cache_lock = threading.Lock()
_direct_history = {}
_direct_snapshot = []
_direct_snapshot_at = None
_direct_feed_state = "warming"
_direct_feed_checked_at = None
DIRECT_SNAPSHOT_MAX_AGE_SECONDS = max(300, int(os.getenv("DIRECT_SNAPSHOT_MAX_AGE_SECONDS", "300")))
_snapshot_night_mode = lambda: False
_night_snapshot_max_age = 360


def configure_snapshot_night_mode(active, max_age):
    global _snapshot_night_mode, _night_snapshot_max_age
    _snapshot_night_mode = active
    _night_snapshot_max_age = max_age


def _snapshot_max_age():
    return max(DIRECT_SNAPSHOT_MAX_AGE_SECONDS, _night_snapshot_max_age) if _snapshot_night_mode() else DIRECT_SNAPSHOT_MAX_AGE_SECONDS
_ingestion_stats = {
    "cycles": 0,
    "buses_received": 0,
    "buses_accepted": 0,
    "buses_rejected": 0,
    "reject_reasons": {},
    "last_cycle_at": None,
    "last_upstream_latency_ms": None,
    "last_source_health": "unknown",
    "last_avg_gps_age_seconds": None,
    "last_buses_disappeared": [],
}
_previous_seen_bus_ids = set()
_validation_last_points = {}
_identity_last_seen = {}
_identity_warnings = []
_validation_previous_points = {}
MAX_CACHE_SECONDS = 3600
PROCESSED_CACHE_SECONDS = max(120, int(int(os.getenv("PREDICTION_COLLECT_INTERVAL_SECONDS", "60")) * 2.5))

NOIDA_POLYGON = [
    (28.69, 77.28),
    (28.70, 77.39),
    (28.63, 77.49),
    (28.54, 77.47),
    (28.45, 77.38),
    (28.40, 77.30),
    (28.52, 77.27),
    (28.62, 77.24)
]

GREATER_NOIDA_POLYGON = [
    (28.63, 77.39),
    (28.62, 77.51),
    (28.55, 77.59),
    (28.45, 77.64),
    (28.34, 77.61),
    (28.30, 77.49),
    (28.33, 77.40),
    (28.45, 77.36),
    (28.54, 77.39)
]


def _point_in_polygon(latitude, longitude, polygon):
    inside = False
    j = len(polygon) - 1

    for i in range(len(polygon)):
        lat_i, lon_i = polygon[i]
        lat_j, lon_j = polygon[j]

        crosses = (lat_i > latitude) != (lat_j > latitude)

        if crosses:
            lon_at_lat = (
                (lon_j - lon_i) * (latitude - lat_i) / (lat_j - lat_i)
                + lon_i
            )

            if longitude < lon_at_lat:
                inside = not inside

        j = i

    return inside


def _in_noida_region(latitude, longitude):
    return (
        _point_in_polygon(latitude, longitude, NOIDA_POLYGON)
        or _point_in_polygon(latitude, longitude, GREATER_NOIDA_POLYGON)
    )


def _parse_timestamp(value):
    return parse_gps_timestamp(value)


def _fix_age_seconds(timestamp, now=None):
    event_time = _parse_timestamp(timestamp)

    if event_time is None:
        return None

    age = (time.time() if now is None else now) - event_time

    if not math.isfinite(age):
        return None

    return max(0, int(age))


def _post_with_dns_fallback(url, headers, timeout=(4, 8)):
    parsed = __import__("urllib.parse", fromlist=["urlparse"]).urlparse(url)
    host = parsed.hostname
    port = parsed.port or 443
    path = parsed.path or "/"
    if parsed.query:
        path = f"{path}?{parsed.query}"

    try:
        return requests.post(
            url,
            headers=headers,
            timeout=timeout,
        )
    except requests.RequestException as first_error:
        resolver = dns.resolver.Resolver(configure=False)
        resolver.nameservers = ["1.1.1.1", "8.8.8.8"]
        resolver.lifetime = 3

        addresses = []
        for record_type in ("A", "AAAA"):
            try:
                answers = resolver.resolve(host, record_type)
                addresses.extend(str(answer) for answer in answers)
            except Exception:
                continue

        if not addresses:
            raise first_error

        body = b""
        request_headers = {
            key: value
            for key, value in headers.items()
            if key.lower() not in {"content-length", "accept-encoding"}
        }
        request_headers["Host"] = host
        request_headers["Accept-Encoding"] = "identity"
        request_headers["Content-Length"] = str(len(body))

        last_error = first_error

        for address in addresses:
            try:
                family = socket.AF_INET6 if ":" in address else socket.AF_INET
                raw_socket = socket.socket(family, socket.SOCK_STREAM)
                raw_socket.settimeout(timeout[1])
                raw_socket.connect((address, port))
                context = ssl.create_default_context()
                tls_socket = context.wrap_socket(raw_socket, server_hostname=host)

                request_lines = [f"POST {path} HTTP/1.1"]
                request_lines.extend(f"{key}: {value}" for key, value in request_headers.items())
                request_data = ("\r\n".join(request_lines) + "\r\n\r\n").encode() + body
                tls_socket.sendall(request_data)

                response = HTTPResponse(tls_socket)
                response.begin()
                payload = response.read()

                class ResponseAdapter:
                    def __init__(self, status, reason, content):
                        self.status_code = status
                        self.ok = 200 <= status < 300
                        self.content = content
                        self.reason = reason

                    def raise_for_status(self):
                        if not self.ok:
                            raise requests.HTTPError(
                                f"{self.status_code} {self.reason}"
                            )

                    def json(self):
                        import json
                        return json.loads(self.content.decode("utf-8"))

                tls_socket.close()
                return ResponseAdapter(response.status, response.reason, payload)
            except Exception as error:
                last_error = error

        raise last_error


DIRECT_HISTORY_MAX_AGE_SECONDS = GPS_HISTORY_SECONDS


def _record_direct_history(buses):
    now = time.time()

    with _cache_lock:
        for bus in buses:
            bus_id = str(bus.get("bus_id") or "").strip().upper()
            source_time = _parse_timestamp(bus.get("source_timestamp") or bus.get("timestamp"))

            if not bus_id or source_time is None or bus.get("speed_valid") is False or bus.get("vehicle_status") == "no_signal":
                continue
            if source_time > now + 120 or source_time < now - DIRECT_HISTORY_MAX_AGE_SECONDS:
                continue

            try:
                latitude = float(bus.get("latitude"))
                longitude = float(bus.get("longitude"))
                speed = float(bus.get("speed"))
            except (TypeError, ValueError):
                continue

            if not all(math.isfinite(value) for value in (latitude, longitude, speed)):
                continue
            if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
                continue

            history = _direct_history.setdefault(bus_id, [])
            point = {
                "time": source_time,
                "latitude": latitude,
                "longitude": longitude,
                "speed": speed,
                "source_timestamp": bus.get("source_timestamp") or bus.get("timestamp"),
            }

            if not 0 <= speed <= 120 or any(p["time"] == source_time for p in history):
                continue
            history.append(point)
            history.sort(key=lambda p: p["time"])

        stale_before = now - DIRECT_HISTORY_MAX_AGE_SECONDS
        for bus_id in list(_direct_history):
            history = _direct_history[bus_id]
            history[:] = [point for point in history if point["time"] >= stale_before]
            if not history:
                _direct_history.pop(bus_id, None)


def get_direct_bus_histories(bus_ids=None, limit=None):
    cutoff = time.time() - DIRECT_HISTORY_MAX_AGE_SECONDS
    with _cache_lock:
        ids = list(_direct_history) if bus_ids is None else {str(b or "").strip().upper() for b in bus_ids if str(b or "").strip()}
        result = {bus_id: [dict(p) for p in _direct_history.get(bus_id, []) if p["time"] >= cutoff] for bus_id in ids}
    if limit is not None:
        return {bus_id: points[-max(1, int(limit)):] for bus_id, points in result.items()}
    return result


def merge_persisted_history(histories):
    """Hydrate the RAM cache after restart without overwriting newer upstream fixes."""
    cutoff = time.time() - DIRECT_HISTORY_MAX_AGE_SECONDS
    with _cache_lock:
        for bus_id, points in histories.items():
            existing = _direct_history.get(bus_id, [])
            combined = {p["time"]: dict(p) for p in points if p["time"] >= cutoff}
            combined.update({p["time"]: p for p in existing if p["time"] >= cutoff})
            _direct_history[bus_id] = sorted(combined.values(), key=lambda p: p["time"])


def capture_live_snapshot():
    started = time.perf_counter()
    data = _fetch_live_data()
    buses = get_direct_live_buses(data)
    return data, buses, round((time.perf_counter() - started) * 1000, 1)


def get_direct_live_buses(data=None, include_persisted_history=False, *, gps_only=False):
    global _direct_snapshot, _direct_snapshot_at, _direct_feed_state, _direct_feed_checked_at

    if data is None:
        response = _post_with_dns_fallback(
            GPS_API_URL,
            headers={
                "User-Agent": "Mozilla/5.0",
                "Accept": "application/json, text/plain, */*",
                "Origin": "https://margdarshi.upsrtcvlt.com",
                "Referer": "https://margdarshi.upsrtcvlt.com/",
            },
            timeout=(4, 8),
        )
        response.raise_for_status()
        data = response.json()

    if not isinstance(data, list):
        raise RuntimeError("Unexpected MARGDARSHI response")

    latest = {}
    genuine_packets = []
    for item in data:
        if not isinstance(item, dict):
            continue
        if not is_local_electric_bus(item):
            continue

        bus_id = str(item.get("bus_id") or "").strip().upper()
        if not bus_id:
            continue

        try:
            latitude = float(item.get("latitude"))
            longitude = float(item.get("longitude"))
        except (TypeError, ValueError):
            continue
        try:
            speed = float(item.get("speed"))
        except (TypeError, ValueError):
            speed = math.nan

        if not math.isfinite(latitude) or not math.isfinite(longitude):
            continue
        if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
            continue

        source_status = str(item.get("vehicle_status") or "").strip().lower().replace(" ", "_").replace("-", "_")
        vehicle_status = (
            "stationary" if source_status == "stationary"
            else "no_signal" if source_status in {"no_signal", "nosignal", "offline", "unavailable"}
            else "live"
        )
        source_timestamp = item.get("timestamp")
        age_seconds = _fix_age_seconds(source_timestamp)

        if age_seconds is None:
            freshness = "unknown"
        elif age_seconds <= 120:
            freshness = "fresh"
        elif age_seconds <= 600:
            freshness = "delayed"
        else:
            freshness = "stale"

        bus = {
            "bus_id": bus_id,
            "depot_name": item.get("depot_name"),
            "fuel_type": item.get("fuel_type"),
            "latitude": latitude,
            "longitude": longitude,
            "speed": max(0.0, speed) if math.isfinite(speed) else 0.0,
            "speed_valid": item.get("speed") is not None and str(item.get("speed")).strip() != "" and math.isfinite(speed) and 0 <= speed <= 120,
            "vehicle_status": vehicle_status,
            "source_vehicle_status": item.get("vehicle_status"),
            "timestamp": source_timestamp,
            "source_timestamp": source_timestamp,
            "gps_fix_time": _parse_timestamp(source_timestamp),
            "gps_age_seconds": age_seconds,
            "gps_freshness": freshness,
            "is_stale": freshness in {"stale", "unknown"} or vehicle_status == "no_signal",
            "location_label": "Last known location" if freshness in {"stale", "unknown"} or vehicle_status == "no_signal" else "GPS location",
            "movement_status": "unknown",
            "direction": None,
            "gps_heading": item.get("heading"),
            "likely_towards": None,
            "prediction_available": False,
            "prediction_applied": False,
            "source": "MARGDARSHI",
        }

        bus["gps_heading"] = bus["heading"] = moving_packet_heading(bus, min_speed=2)

        genuine_packets.append(bus)
        old = latest.get(bus_id)
        if old is None:
            latest[bus_id] = bus
        else:
            old_time = _parse_timestamp(old.get("timestamp"))
            new_time = _parse_timestamp(source_timestamp)
            if new_time is not None and (old_time is None or new_time > old_time):
                latest[bus_id] = bus

    buses = list(latest.values())
    if gps_only:
        # The on-demand backup never publishes to the main collector or runs ML.
        return buses
    _record_direct_history(genuine_packets)
    histories = get_direct_bus_histories(latest, limit=2)
    for bus in buses:
        history = histories.get(bus["bus_id"], [])
        if bus["heading"] is not None or len(history) < 2 or bus["gps_freshness"] != "fresh" or bus["is_stale"]:
            continue
        if bus["vehicle_status"] == "stationary" or bus["speed"] < 2:
            continue
        previous, current = history
        seconds = current["time"] - previous["time"]
        if current["time"] != _parse_timestamp(bus["timestamp"]) or not 0 < seconds <= 120:
            continue
        coordinates = (previous["latitude"], previous["longitude"], current["latitude"], current["longitude"])
        metres = calculate_distance(*coordinates) * 1000
        if 5 < metres <= 25 * seconds:
            bus["heading"] = calculate_bearing(*coordinates)

    # Forecast the new GPS packet before publishing it. Only the cached model
    # and local history are used; slow route/database enrichment cannot delay it.
    from services.forecast_training_service import forecasts_for_fixes
    forecast_started = time.perf_counter()
    forecast_histories = get_direct_bus_histories(latest)
    forecasts = forecasts_for_fixes(buses, forecast_histories)
    for bus in buses:
        forecast = forecasts.get(bus["bus_id"])
        bus["forecast_3m"] = forecast
        bus["forecast_3m_available"] = forecast is not None
        bus["forecast_sync_status"] = "synchronized" if forecast else "unavailable"

    forecast_ms = (time.perf_counter() - forecast_started) * 1000
    checked_at = time.time()

    with _cache_lock:
        previous_by_id = {bus["bus_id"]: bus for bus in _direct_snapshot}
        for bus in buses:
            previous = previous_by_id.get(bus["bus_id"], {})
            last = previous.get("forecast_3m") or previous.get("previous_forecast_3m")
            if (not bus["forecast_3m_available"] and not bus.get("is_stale")
                    and not bus.get("data_stale") and bus.get("vehicle_status") != "no_signal"
                    and isinstance(last, dict)):
                origin = last.get("origin_fix_time")
                fix = bus.get("gps_fix_time")
                if (isinstance(origin, (int, float)) and isinstance(fix, (int, float))
                        and 0 <= checked_at - origin <= 120 and origin <= fix):
                    # Separate historical estimate; never claim this matches the new fix.
                    bus["previous_forecast_3m"] = last
        _direct_snapshot = copy.deepcopy(buses)
        _direct_snapshot_at = checked_at
        _direct_feed_checked_at = checked_at
        _direct_feed_state = "available" if buses else "empty"

    print(f"Forecast snapshot published: buses={len(buses)} forecasts={sum(b['forecast_3m_available'] for b in buses)} inference_ms={forecast_ms:.1f} published_at={checked_at:.3f}", flush=True)
    print(
        f"Raw MARGDARSHI GPS parsed: buses={len(buses)}; history-backed movement analysis follows",
        flush=True,
    )
    return buses


def get_direct_snapshot_status():
    with _cache_lock:
        checked_at = _direct_feed_checked_at
        state = _direct_feed_state
        count = len(_direct_snapshot)
    age = None if checked_at is None else max(0, int(time.time() - checked_at))
    if checked_at is None:
        state = "warming"
    elif age > _snapshot_max_age():
        state = "expired"
    return {
        "state": state,
        "bus_count": count if state == "available" else 0,
        "snapshot_age_seconds": age,
        "max_age_seconds": _snapshot_max_age(),
        "last_feed_check_at": checked_at,
    }

def get_cached_direct_live_buses():
    with _cache_lock:
        if not _direct_snapshot or _direct_snapshot_at is None:
            return []
        age = time.time() - _direct_snapshot_at
        if age > _snapshot_max_age():
            return []
        buses = copy.deepcopy(_direct_snapshot)

    snapshot_stale = age > max(120, int(os.getenv("PREDICTION_COLLECT_INTERVAL_SECONDS", "60")) * 2)
    for bus in buses:
        bus["snapshot_age_seconds"] = int(age)
        bus["snapshot_stale"] = snapshot_stale
        if snapshot_stale or bus["gps_age_seconds"] is None or bus["gps_age_seconds"] + age > 120:
            bus["gps_heading"] = bus["heading"] = None
            bus["data_stale"] = True
            bus["forecast_3m"] = None
            bus["forecast_3m_available"] = False
            bus["forecast_sync_status"] = "stale"
            bus.pop("previous_forecast_3m", None)
        if snapshot_stale:
            bus["is_stale"] = True
            bus["data_stale"] = True
            bus["position_confidence"] = "low"
            bus["location_label"] = "Last known location"
            bus["movement_is_current"] = False
            bus["movement_label"] = "Last known movement"
    return buses


def _fetch_live_data():
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36",
        "Accept": "application/json, text/plain, */*",
        "Origin": "https://margdarshi.upsrtcvlt.com",
        "Referer": "https://margdarshi.upsrtcvlt.com/",
    }

    last_error = None

    for attempt in range(2):
        try:
            response = _post_with_dns_fallback(
                GPS_API_URL,
                headers=headers,
                timeout=(4, 8),
            )
            response.raise_for_status()

            data = response.json()

            if not isinstance(data, list):
                raise ValueError("MARGDARSHI returned an unexpected response")

            print(f"MARGDARSHI returned {len(data)} raw buses", flush=True)
            return data

        except (requests.RequestException, ValueError) as error:
            last_error = error

            if attempt < 1:
                time.sleep(1)

    raise RuntimeError(f"MARGDARSHI live GPS request failed: {last_error}")


def _process_live_buses(data, upstream_latency_ms=None):
    from services.direction_service import update_bus_history
    from services.ml_prediction_service import analyze_buses, load_latest_points, load_recent_points, prepare_histories, record_ingestion_log, record_validation_audit
    from services.validation_service import validate_gps_batch
    from services.position_trust_service import match_history, match_position
    electric_buses = [
        item
        for item in data
        if isinstance(item, dict)
        and is_local_electric_bus(item)
    ]

    raw_electric_count = len(electric_buses)
    latest_by_bus = {}

    for item in electric_buses:
        bus_id = str(item.get("bus_id") or "").strip().upper()
        if not bus_id:
            continue

        status = (
            str(item.get("vehicle_status") or "")
            .strip()
            .lower()
            .replace(" ", "_")
            .replace("-", "_")
        )
        current = latest_by_bus.get(bus_id)

        if current is None:
            latest_by_bus[bus_id] = item
            continue

        current_status = (
            str(current.get("vehicle_status") or "")
            .strip()
            .lower()
            .replace(" ", "_")
            .replace("-", "_")
        )
        item_time = _parse_timestamp(item.get("timestamp"))
        current_time = _parse_timestamp(current.get("timestamp"))
        item_online = status not in {"no_signal", "nosignal", "offline", "unavailable"}
        current_online = current_status not in {"no_signal", "nosignal", "offline", "unavailable"}

        if item_online and not current_online:
            latest_by_bus[bus_id] = item
        elif item_online == current_online and item_time is not None and (
            current_time is None or item_time > current_time
        ):
            latest_by_bus[bus_id] = item

    electric_buses = list(latest_by_bus.values())

    print(
        f"GPS feed received {len(data)} raw records; "
        f"{raw_electric_count} local electric fleet records; "
        f"{len(electric_buses)} unique buses after dedupe",
        flush=True,
    )

    if not electric_buses:
        return []

    global _validation_last_points

    with _cache_lock:
        previous_points = {
            bus_id: dict(point)
            for bus_id, point in _validation_last_points.items()
        }

    validation = validate_gps_batch(
        electric_buses,
        previous_points=previous_points,
    )

    buses = validation["accepted"]
    trackable_buses = validation["trackable"]

    with _cache_lock:
        _validation_last_points = {
            item["bus_id"]: dict(item)
            for item in trackable_buses
        }

    print(
        f"GPS validation: received={validation['stats']['received']} "
        f"accepted={validation['stats']['accepted']} "
        f"rejected={validation['stats']['rejected']} "
        f"reasons={validation['stats']['reject_reasons']}",
        flush=True,
    )

    try:
        record_validation_audit(validation)
    except Exception as error:
        print(f"GPS audit write failed; continuing: {error}", flush=True)

    now = time.time()

    with _cache_lock:
        _ingestion_stats["cycles"] += 1
        _ingestion_stats["buses_received"] += validation["stats"]["received"]
        _ingestion_stats["buses_accepted"] += validation["stats"]["accepted"]
        _ingestion_stats["buses_rejected"] += validation["stats"]["rejected"]
        accepted_ids = {item["bus_id"] for item in trackable_buses}
        disappeared = sorted(_previous_seen_bus_ids - accepted_ids)
        _previous_seen_bus_ids.clear()
        _previous_seen_bus_ids.update(accepted_ids)
        ages = [
            int(_fix_age_seconds(item.get("timestamp"), now))
            for item in buses
            if _fix_age_seconds(item.get("timestamp"), now) is not None
        ]

        _ingestion_stats["last_cycle_at"] = datetime.now(timezone.utc).isoformat()
        _ingestion_stats["last_avg_gps_age_seconds"] = (
            round(sum(ages) / len(ages), 1) if ages else None
        )
        _ingestion_stats["last_buses_disappeared"] = disappeared
        current_time = time.time()
        for item in trackable_buses:
            bus_id = item["bus_id"]
            previous_identity = _identity_last_seen.get(bus_id)
            if previous_identity:
                gap_seconds = current_time - previous_identity["seen_at"]
                distance_km = calculate_distance(
                    previous_identity["latitude"],
                    previous_identity["longitude"],
                    item["latitude"],
                    item["longitude"],
                )
                if gap_seconds > 4 * 3600 and distance_km > 15:
                    _identity_warnings.append({
                        "bus_id": bus_id,
                        "upstream_id": item["upstream_id"],
                        "gap_hours": round(gap_seconds / 3600, 1),
                        "distance_km": round(distance_km, 2),
                        "warning": "identity_reappeared_with_discontinuity",
                    })
                    del _identity_warnings[:-50]

            _identity_last_seen[bus_id] = {
                "seen_at": current_time,
                "latitude": item["latitude"],
                "longitude": item["longitude"],
                "upstream_id": item["upstream_id"],
            }

        if len(_identity_last_seen) > 500:
            for stale_id, _ in sorted(
                _identity_last_seen.items(),
                key=lambda entry: entry[1].get("seen_at", 0),
            )[:len(_identity_last_seen) - 500]:
                _identity_last_seen.pop(stale_id, None)

        for reason, count in validation["stats"]["reject_reasons"].items():
            _ingestion_stats["reject_reasons"][reason] = (
                _ingestion_stats["reject_reasons"].get(reason, 0) + count
            )

    try:
        record_ingestion_log(
            recorded_at=_ingestion_stats["last_cycle_at"],
            buses_received=validation["stats"]["received"],
            buses_accepted=validation["stats"]["accepted"],
            buses_rejected=validation["stats"]["rejected"],
            avg_gps_age_seconds=_ingestion_stats["last_avg_gps_age_seconds"],
            upstream_latency_ms=upstream_latency_ms,
            anomalies_detected=len(validation["rejected"]),
        )
    except Exception as error:
        print(f"Ingestion log write failed; continuing: {error}", flush=True)

    if not buses:
        return []

    trackable_buses = validation["trackable"]

    for result in buses:
        fix_age = _fix_age_seconds(result.get("timestamp"), now)
        result["fix_age_seconds"] = fix_age
        result["gps_age_seconds"] = fix_age
        result["data_stale"] = bool(
            result.get("fix_unchanged")
            or fix_age is None
            or fix_age > 180
        )
        result["source_health"] = (
            "fresh" if not result.get("fix_unchanged") and fix_age is not None and fix_age <= 90
            else "aging" if not result.get("fix_unchanged") and fix_age is not None and fix_age <= 180
            else "stale"
        )

    try:
        histories = get_direct_bus_histories([bus["bus_id"] for bus in buses])
        for bus in buses:
            fix_time = _parse_timestamp(bus.get("timestamp"))
            histories[bus["bus_id"]] = [point for point in histories.get(bus["bus_id"], []) if fix_time is not None and fix_time - ROUTE_PREDICTION_SECONDS <= point["time"] <= fix_time]
    except Exception as error:
        print(f"GPS history processing failed; continuing without history: {error}", flush=True)
        histories = {}

    for result in buses:
        bus_id = str(result.get("bus_id") or "").strip().upper()
        history = histories.get(bus_id, [])
        direction = update_bus_history(result, history)

        if direction:
            result.update(direction)

        heading = result.get("heading")
        try:
            heading = float(heading) if heading is not None else None
        except (TypeError, ValueError):
            heading = None

        result.update(
            match_position(
                bus_id,
                result["latitude"],
                result["longitude"],
                heading,
            )
        )
        result["route_match_history"] = match_history(bus_id, history)

        if result.get("route_match_status") == "off_route":
            result["gps_route_anomaly"] = True

        if history:
            result["validated_latitude"] = history[-1]["latitude"]
            result["validated_longitude"] = history[-1]["longitude"]
            result["canonical_latitude"] = history[-1]["latitude"]
            result["canonical_longitude"] = history[-1]["longitude"]
        else:
            result["validated_latitude"] = result["latitude"]
            result["validated_longitude"] = result["longitude"]
            result["canonical_latitude"] = result["latitude"]
            result["canonical_longitude"] = result["longitude"]

    try:
        # Keep short-term position/anomaly model workload unchanged.
        short_histories = {bid: [p for p in points if p['time'] >= points[-1]['time'] - LIVE_HISTORY_SECONDS] if points else [] for bid, points in histories.items()}
        ml_analysis = analyze_buses(buses, histories=short_histories)
    except Exception as error:
        print(f"ML analysis failed; continuing with live GPS data: {error}", flush=True)
        ml_analysis = {}

    for result in buses:
        prediction = ml_analysis.get(
            str(result.get("bus_id") or "").strip().upper()
        )

        if prediction:
            result.update(prediction)

    return buses


def get_ingestion_stats():
    with _cache_lock:
        return {
            **_ingestion_stats,
            "reject_reasons": dict(_ingestion_stats["reject_reasons"]),
            "last_buses_disappeared": list(_ingestion_stats["last_buses_disappeared"]),
            "identity_warnings": list(_identity_warnings[-50:]),
        }



def _published_row(bus, previous, now):
    # Duplicate packets do not start a new estimate or extend its lifetime.
    # Keep the original calculation only for the exact same fresh observation.
    if (previous and bus.get("fix_unchanged") and previous.get("enrichment_status") == "complete"
            and not previous.get("data_stale") and not previous.get("is_stale")
            and bus.get("vehicle_status") not in ("no_signal", "offline", "unavailable")
            and all(bus.get(k) == previous.get(k) for k in
                    ("bus_id", "timestamp", "latitude", "longitude", "vehicle_status", "speed"))):
        origin = parse_gps_timestamp(previous.get("timestamp"), now)
        if origin is not None and 0 <= now - origin <= 120:
            return dict(previous)
    retain_route_estimate(bus, previous, now)
    return dict(bus)


def retain_route_estimate(bus, previous, now):
    """Carry only the last stop label across refreshes, never position or ETA."""
    if not previous or previous.get("bus_id") != bus.get("bus_id"):
        return
    for row in (bus, previous):
        if (row.get("data_stale") or row.get("is_stale") or row.get("snapshot_stale")
                or row.get("vehicle_status") in ("no_signal", "offline", "unavailable")):
            return
    if (bus.get("enrichment_status") == "complete" and bus.get("likely_next_stop")
            and previous.get("enrichment_status") == "complete"
            and bus["likely_next_stop"] == previous.get("likely_next_stop")
            and bus.get("timestamp") != previous.get("timestamp")):
        return
    if (bus.get("enrichment_status") == "complete" and bus.get("likely_next_stop")
            and (bus.get("stop_source") == "corridor_history"
                 or (bus.get("route_path_id") and bus.get("route_confidence") in ("High", "Medium")))):
        return

    def fix(row):
        return parse_gps_timestamp(row.get("gps_fix_time") or row.get("source_timestamp")
                                   or row.get("timestamp"), now)

    old, current = fix(previous), fix(bus)
    if old is None or current is None or old > current or current - old > 120:
        return
    prior = previous.get("previous_route_estimate")
    if not prior and previous.get("enrichment_status") == "complete":
        prior = {"next_stop": previous.get("likely_next_stop"), "origin_fix_time": old}
        for key in ("route_id", "route_path_id", "gps_heading", "latitude", "longitude"):
            if previous.get(key) is not None:
                prior[key] = previous[key]
    if not can_keep(bus, prior, now):
        return
    if parse_gps_timestamp(prior["origin_fix_time"], now) > old:
        return
    # Legacy snapshots have a timestamp and label only. Anchor the first
    # observed stop within the original freshness window.
    if position(prior) is None and position(previous) and previous.get("speed") == 0:
        prior = dict(prior, latitude=previous["latitude"], longitude=previous["longitude"])
    bus["previous_route_estimate"] = dict(prior)


def refresh_noida_electric_buses(enrich=None, captured=None):
    global _last_good_buses, _last_good_at
    global _latest_processed_buses, _latest_processed_at
    global _latest_raw_electric_buses, _latest_raw_electric_at

    started_at = time.perf_counter()

    try:
        data, direct_buses, upstream_latency_ms = captured if captured is not None else capture_live_snapshot()
        raw_electric_buses = [
            dict(item)
            for item in data
            if isinstance(item, dict)
            and is_local_electric_bus(item)
        ]

        with _cache_lock:
            _latest_raw_electric_buses = [dict(bus) for bus in raw_electric_buses]
            _latest_raw_electric_at = time.time()

        buses = _process_live_buses(data, upstream_latency_ms=upstream_latency_ms)
        if enrich and buses:
            try:
                from services.forecast_training_service import _load_model
                _load_model()
                buses = enrich(buses)
            except Exception as error:
                print(f"Background enrichment unavailable: {type(error).__name__}", flush=True)
                for bus in buses:
                    bus.setdefault("enrichment_status", "unavailable")

        with _cache_lock:
            _ingestion_stats["last_upstream_latency_ms"] = upstream_latency_ms
            _ingestion_stats["last_source_health"] = (
                "healthy" if buses else "empty_after_validation"
            )

        if buses:
            now = time.time()

            with _cache_lock:
                previous = {row["bus_id"]: row for row in _latest_processed_buses}
                _latest_processed_buses = [
                    _published_row(bus, previous.get(bus["bus_id"]), now) for bus in buses
                ]
                _latest_processed_at = now
                _last_good_buses = [dict(bus) for bus in buses]
                _last_good_at = now

        return buses

    except Exception as error:
        raise RuntimeError(f"Noida bus refresh failed: {error}") from error



def refresh_direct_snapshot():
    data = _fetch_live_data()
    buses = get_direct_live_buses(data, include_persisted_history=False)
    try:
        from services.ml_prediction_service import record_positions
        record_positions(buses)
    except Exception as error:
        print(f"Persistent forecast history write failed; live tracking will continue: {type(error).__name__}", flush=True)
    return buses


def get_latest_raw_electric_buses():
    with _cache_lock:
        if _latest_raw_electric_buses:
            return [dict(bus) for bus in _latest_raw_electric_buses]
    return []


def get_noida_electric_buses(force_refresh=False):
    with _cache_lock:
        if (
            _latest_processed_buses
            and _latest_processed_at
            and time.time() - _latest_processed_at <= PROCESSED_CACHE_SECONDS
        ):
            return [dict(bus) for bus in _latest_processed_buses]

        if _last_good_buses and _last_good_at:
            age = time.time() - _last_good_at

            if age <= MAX_CACHE_SECONDS:
                cached = [dict(bus) for bus in _last_good_buses]

                for bus in cached:
                    bus["cache_age_seconds"] = int(age)

                    fix_age = bus.get("fix_age_seconds")
                    bus["data_stale"] = bool(
                        bus.get("data_stale")
                        or (
                            fix_age is not None
                            and fix_age > 180
                        )
                        or age > PROCESSED_CACHE_SECONDS
                    )

                return cached

    return []
