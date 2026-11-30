"""Shared GPS history retention policy; no per-vehicle storage quota."""
import os

GPS_HISTORY_MINUTES = max(30, min(45, int(os.getenv("GPS_HISTORY_MINUTES", "45"))))
GPS_HISTORY_SECONDS = GPS_HISTORY_MINUTES * 60
GPS_FUTURE_TOLERANCE_SECONDS = 120
