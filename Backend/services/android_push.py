"""Build 46 reads public Firebase client config and subscribes to one FCM topic."""
import json
import os
from contextlib import closing
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException
from services.push_alerts import Alert, message
from services import analytics_service as db
from services.table_security import secure_tracker_table

router = APIRouter()
PROJECT = "noidabustracking28934210"


def credentials():
    from google.oauth2.service_account import Credentials
    info = json.loads(os.environ["FCM_SERVICE_ACCOUNT_JSON"])
    if info["project_id"] != PROJECT or info["token_uri"] != "https://oauth2.googleapis.com/token":
        raise ValueError("Wrong project or token endpoint")
    return Credentials.from_service_account_info(info, scopes=["https://www.googleapis.com/auth/firebase.messaging"])


def ready():
    try:
        return bool(credentials())
    except Exception:
        return False


class Message(Alert):
    id: UUID


def deliver(payload):
    from google.auth.transport.requests import AuthorizedSession
    with AuthorizedSession(credentials()) as session:
        result = session.post(f"https://fcm.googleapis.com/v1/projects/{PROJECT}/messages:send",
                              json={"message": payload}, timeout=12)
        result.raise_for_status()
        return bool(result.json().get("name"))


def authorize(token):
    if not db.verify_admin_token(token):
        raise HTTPException(401, "Invalid admin token")


def history(conn):
    cur = conn.cursor()
    cur.execute("""CREATE TABLE IF NOT EXISTS push_history (
        id TEXT PRIMARY KEY, created TEXT NOT NULL, title TEXT NOT NULL,
        body TEXT NOT NULL, status TEXT NOT NULL)""")
    if db.DATABASE_URL:
        cur.execute("SELECT relrowsecurity FROM pg_class WHERE oid='public.push_history'::regclass")
        if not cur.fetchone()[0]:
            secure_tracker_table(cur, "push_history")
    conn.commit()


def permissions(conn):
    def field(key):
        return f"metadata->>'{key}'" if db.DATABASE_URL else f"json_extract(metadata, '$.{key}')"
    rows = conn.execute(f"""
        WITH reports AS (
          SELECT visitor_id, event_time, id,
            lower(trim(COALESCE({field('permission_status')}, {field('notification_permission')}, ''))) AS state
          FROM analytics_events WHERE source='android' AND path IN ('/mobile','/mobile/fleet')
          AND visitor_id IS NOT NULL AND visitor_id <> ''
        ), ranked AS (
          SELECT state, row_number() OVER (PARTITION BY visitor_id ORDER BY event_time DESC,id DESC) AS rn
          FROM reports WHERE state IN ('granted','allowed','denied','permanently_denied','skipped','revoked','later','unasked')
        ) SELECT state,count(*) FROM ranked WHERE rn=1 GROUP BY state""")
    counts = dict.fromkeys(['allowed','denied','skipped','revoked','unasked'], 0)
    for state, count in rows:
        counts[{'later':'skipped','granted':'allowed','permanently_denied':'denied'}.get(state,state)] += count
    return counts


@router.get("/api/admin/push")
def dashboard(x_admin_token: str | None = Header(None)):
    authorize(x_admin_token)
    db._init_db()
    with closing(db._connect()) as conn:
        history(conn)
        rows = conn.execute("SELECT created,title,body,status FROM push_history ORDER BY created DESC LIMIT 10")
        return {"configured": ready(), "history": [dict(zip(("created","title","body","status"), r)) for r in rows],
                "permissions": permissions(conn)}


@router.post("/api/admin/push")
def send(msg: Message, x_admin_token: str | None = Header(None)):
    authorize(x_admin_token)
    if not msg.title.strip() or not msg.body.strip():
        raise HTTPException(422, "Title and message required")
    try:
        payload = message(msg)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    if not ready():
        raise HTTPException(503, "Firebase is not configured")
    p = "%s" if db.DATABASE_URL else "?"
    with closing(db._connect()) as conn:
        history(conn)
        row = conn.execute(f"INSERT INTO push_history VALUES ({','.join([p]*5)}) ON CONFLICT(id) DO NOTHING",
                           (str(msg.id), datetime.now(timezone.utc).isoformat(), msg.title, msg.body, "Pending"))
        conn.commit()
        if not row.rowcount:
            raise HTTPException(409, "Already submitted. Check history.")
        try:
            accepted = deliver(payload)
        except Exception:
            accepted = False
        status = "Accepted by FCM" if accepted else "Unconfirmed"
        conn.execute(f"UPDATE push_history SET status={p} WHERE id={p}", (status, str(msg.id)))
        conn.commit()
        if not accepted:
            raise HTTPException(502, "FCM acceptance unconfirmed. Check history before retrying.")
        return {"accepted": True, "status": status}
