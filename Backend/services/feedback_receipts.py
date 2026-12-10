"""Private feedback receipts and admin-only inbox; never store visitor IDs."""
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
            cursor.execute("""CREATE TABLE IF NOT EXISTS feedback_inbox (
                reference VARCHAR(32) PRIMARY KEY REFERENCES feedback_receipts(reference),
                rating VARCHAR(20) NOT NULL, feedback_type VARCHAR(50) NOT NULL,
                message VARCHAR(1500) NOT NULL, created_at BIGINT NOT NULL,
                email_status VARCHAR(24) NOT NULL DEFAULT 'not_confirmed'
            )""")
            secure_tracker_table(cursor, "feedback_inbox")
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


def save_submission(reference, rating, feedback_type, message):
    """Commit receipt and content together before attempting external delivery."""
    if not DATABASE_URL:
        return False
    now = int(time.time())
    with closing(_connect()) as conn:
        _ensure(conn)
        with closing(conn.cursor()) as cursor:
            cursor.execute("INSERT INTO feedback_receipts(reference,status,updated_at) VALUES (%s,%s,%s)", (reference, "received", now))
            cursor.execute("INSERT INTO feedback_inbox(reference,rating,feedback_type,message,created_at) VALUES (%s,%s,%s,%s,%s)", (reference,rating,feedback_type,message,now))
        conn.commit()
    return True


def mark_email_delivered(reference):
    with closing(_connect()) as conn:
        _ensure(conn)
        with closing(conn.cursor()) as cursor:
            cursor.execute("UPDATE feedback_inbox SET email_status='delivered' WHERE reference=%s", (reference,))
        conn.commit()


def list_inbox(limit=30, before=None):
    if not DATABASE_URL:
        raise RuntimeError("Durable feedback storage unavailable")
    with closing(_connect()) as conn:
        _ensure(conn)
        with closing(conn.cursor()) as cursor:
            sql = """SELECT i.reference,i.rating,i.feedback_type,i.message,i.created_at,i.email_status,r.status
                FROM feedback_inbox i JOIN feedback_receipts r ON r.reference=i.reference"""
            if before is None:
                cursor.execute(sql + " ORDER BY i.created_at DESC,i.reference DESC LIMIT %s", (limit,))
            else:
                cursor.execute(sql + " WHERE (i.created_at,i.reference)<(%s,%s) ORDER BY i.created_at DESC,i.reference DESC LIMIT %s", (*before,limit))
            return [dict(zip(("reference","rating","feedback_type","message","created_at","email_status","status"),row)) for row in cursor.fetchall()]
