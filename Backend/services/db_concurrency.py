"""Bounded PostgreSQL contention recovery; never retry ambiguous commits."""
from functools import wraps
import random
import time

# Shared with the one-time ML migration. Schema transactions always acquire
# this lock before touching any ML relation, including during rolling deploys.
ML_SCHEMA_LOCK = 138244601
VALIDATION_LOG_LOCK = 138244602
INGESTION_LOG_LOCK = 138244603
GPS_WRITE_LOCK = 138244604
ROUTE_WRITE_LOCK = 138244605
RETRY_SQLSTATES = frozenset({"40P01", "40001", "55P03"})
MAX_ATTEMPTS = 3

def schema_lock(cursor):
    cursor.execute("SET LOCAL lock_timeout = '5s'")
    cursor.execute("SET LOCAL statement_timeout = '15s'")
    cursor.execute("SELECT pg_advisory_xact_lock(%s)", (ML_SCHEMA_LOCK,))

def writer_lock(cursor, key):
    cursor.execute("SET LOCAL lock_timeout = '3s'")
    cursor.execute("SET LOCAL statement_timeout = '8s'")
    cursor.execute("SELECT pg_advisory_xact_lock(%s)", (key,))

def retry_contention(fn):
    """Retry the whole operation, not a statement in an aborted transaction.

    The decorated operation owns and closes its connection. Only known
    PostgreSQL transaction/lock failures are retried; network/unknown commit
    outcomes, permissions and SQL errors are propagated without replay.
    """
    @wraps(fn)
    def call(*args, **kwargs):
        for attempt in range(MAX_ATTEMPTS):
            try:
                return fn(*args, **kwargs)
            except Exception as exc:
                if getattr(exc, "sqlstate", None) not in RETRY_SQLSTATES or attempt == MAX_ATTEMPTS-1:
                    raise
                print(f"DB contention retry: {getattr(fn, '__name__', type(fn).__name__)} ({attempt+1}/{MAX_ATTEMPTS-1})", flush=True)
                time.sleep(0.15 * 2**attempt + random.uniform(0, .1))
    return call
