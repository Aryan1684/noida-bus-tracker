"""Private feedback status receipts; do not store feedback messages or visitor IDs."""
from contextlib import closing
import threading
import time
import uuid
from services.analytics_service import DATABASE_URL, _connect
from services.table_security import secure_tracker_table

STATUSES = ("received", "under_review", "planned", "released")
_lock = threading.Lock()
_ready = False

def _ensure(conn):
    global _ready
    with _lock:
        if _ready:
            return
        with closing(conn.cursor()) as cursor:
            cursor.execute("CREATE TABLE IF NOT EXISTS feedback_receipts (reference VARCHAR(32) PRIMARY KEY, status VARCHAR(24) NOT NULL, updated_at BIGINT NOT NULL)")
            secure_tracker_table(cursor, "feedback_receipts")
        conn.commit()
        _ready = True

def new_reference():
    return uuid.uuid4().hex

def save_received(reference):
    if not DATABASE_URL:
        return False
    with closing(_connect()) as conn:
        _ensure(conn)
        with closing(conn.cursor()) as cursor:
            cursor.execute("INSERT INTO feedback_receipts(reference,status,updated_at) VALUES (%s,%s,%s)", (reference, "received", int(time.time())))
        conn.commit()
    return True

def get_receipt(reference):
    if not DATABASE_URL:
        raise RuntimeError("Durable receipt storage unavailable")
    with closing(_connect()) as conn:
        _ensure(conn)
        with closing(conn.cursor()) as cursor:
            cursor.execute("SELECT status,updated_at FROM feedback_receipts WHERE reference=%s", (reference,))
            row=cursor.fetchone()
    return {"reference":reference,"status":row[0],"updated_at":row[1]} if row else None

def update_receipt(reference, status):
    if status not in STATUSES:
        raise ValueError("Invalid status")
    if not DATABASE_URL:
        raise RuntimeError("Durable receipt storage unavailable")
    now=int(time.time())
    with closing(_connect()) as conn:
        _ensure(conn)
        with closing(conn.cursor()) as cursor:
            cursor.execute("UPDATE feedback_receipts SET status=%s,updated_at=%s WHERE reference=%s", (status,now,reference))
            found=cursor.rowcount
        conn.commit()
    return {"reference":reference,"status":status,"updated_at":now} if found else None
