"""Run only API replicas. No collector or training process on this image."""
import json
import os
from pathlib import Path

CONFIG = Path("/run/secrets/tracker_api")
ALLOWED = {
    "DATABASE_URL", "ML_DATABASE_URL", "ML_DATABASE_CUTOVER", "ML_MIGRATION_SOURCE_URL",
    "ANALYTICS_DATABASE_URL", "TRACKER_WORKER_URL", "TRACKER_WORKER_TOKEN",
    "TRACKER_REDIS_URL", "ADMIN_TOKEN_HASH", "MONITOR_TOKEN_HASH",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "OTEL_EXPORTER_OTLP_TRACES_HEADERS",
    "MAPTILER_API_KEY", "MAPTILER_STANDBY_ENABLED", "MAPTILER_STANDBY_SERVER_KEY",
    "MAPTILER_STANDBY_BROWSER_KEY", "MAPTILER_ACTIVE_PROVIDER",
    "BREVO_API_KEY", "FEEDBACK_FROM_EMAIL", "FEEDBACK_ADMIN_EMAIL",
    "WEB3FORMS_FEEDBACK_KEY", "WEB3FORMS_REPORT_KEY",
}


def run():
    values = json.loads(CONFIG.read_text())
    if not isinstance(values, dict) or set(values) - ALLOWED or not all(isinstance(v, str) for v in values.values()):
        raise SystemExit("Invalid API secret configuration")
    if not all(values.get(k) for k in ("TRACKER_WORKER_TOKEN", "TRACKER_WORKER_URL", "ADMIN_TOKEN_HASH", "TRACKER_REDIS_URL")):
        raise SystemExit("Missing shared API settings")
    os.environ.update(values)
    os.environ["BACKEND_ROLE"] = "api"
    os.execvp("python", ["python", "-m", "uvicorn", "main:app", "--host", "0.0.0.0",
                         "--port", "8080", "--no-access-log", "--timeout-keep-alive", "5"])


if __name__ == "__main__":
    run()
