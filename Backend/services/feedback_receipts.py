"""Optional persistent, privacy-minimized receipt tracking for Web3Forms submissions.

No message, rating, bus number, IP address or visitor ID is retained here.
The unguessable receipt is returned only after Web3Forms accepts a submission.
"""
import logging
import re
import secrets
import threading

from services.analytics_service import DATABASE_URL
from services.table_security import secure_tracker_table

log = logging.getLogger(__name__)
STAGES = ("received", "under_review", "planned", "released")
REF_PATTERN = re.compile(r"^[a-f0-9]{32}$")
_schema_ready = False
_schema_lock = threading.Lock()


def new_reference():
    return secrets.token_hex(16)


def valid_reference(value):
    return isinstance(value, str) and REF_PATTERN.fullmatch(value) is not None


def _connect():
    import psycopg
    return psycopg.connect(DATABASE_URL, connect_timeout=2,
                           options='-c statement_timeout=1500 -c lock_timeout=500')


def _ensure_schema():
    global _schema_ready
    if not DATABASE_URL:
        return False
    with _schema_lock:
        if _schema_ready:
            return True
        with _connect() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    CREATE TABLE IF NOT EXISTS public.feedback_receipts (
                        reference VARCHAR(32) PRIMARY KEY,
                        kind VARCHAR(10) NOT NULL CHECK (kind IN ('feedback','report')),
                        status VARCHAR(20) NOT NULL CHECK (status IN ('received','under_review','planned','released')),
                        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    )
                """)
                secure_tracker_table(cur, "feedback_receipts")
            conn.commit()
        _schema_ready = True
    return True


def register_receipt(reference, kind):
    if not valid_reference(reference) or kind not in ("feedback", "report"):
        raise ValueError("Invalid receipt")
    try:
        if not _ensure_schema():
            return False
        with _connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "INSERT INTO public.feedback_receipts(reference,kind,status) VALUES (%s,%s,'received')",
                    (reference, kind),
                )
        return True
    except Exception:
        log.warning("Feedback receipt storage unavailable", exc_info=False)
        return False


def lookup_receipt(reference):
    if not valid_reference(reference):
        return None
    if not _ensure_schema():
        raise RuntimeError("Persistent receipt tracking unavailable")
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT kind,status,updated_at FROM public.feedback_receipts WHERE reference=%s", (reference,))
            row = cur.fetchone()
    if not row:
        return None
    return {"reference": reference, "kind": row[0], "status": row[1],
            "updated_at": row[2].isoformat()}


def update_receipt(reference, status):
    if not valid_reference(reference) or status not in STAGES:
        raise ValueError("Invalid receipt or status")
    if not _ensure_schema():
        raise RuntimeError("Persistent receipt tracking unavailable")
    with _connect() as conn:
        with conn.cursor() as cur:
            cur.execute("""
                UPDATE public.feedback_receipts SET status=%s, updated_at=NOW()
                WHERE reference=%s RETURNING kind,status,updated_at
            """, (status, reference))
            row = cur.fetchone()
    if not row:
        return None
    return {"reference": reference, "kind": row[0], "status": row[1],
            "updated_at": row[2].isoformat()}
