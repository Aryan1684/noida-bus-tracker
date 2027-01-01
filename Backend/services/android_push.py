"""Build 46 reads public Firebase client config and subscribes to one FCM topic."""
import json
import os
import re
import requests
from contextlib import closing
from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException
from services.push_alerts import Alert, message
from services import analytics_service as db
from services.table_security import secure_tracker_table

router = APIRouter()
PROJECT = "noidabustracking28934210"


def service_account_json():
    primary = os.getenv("FCM_SERVICE_ACCOUNT_JSON", "").strip()
    if primary:
        return primary
    # Compatibility for a Render import that preserved the two column labels.
    if os.getenv("Key", "").strip() == "FCM_SERVICE_ACCOUNT_JSON":
        return os.getenv("Value", "").strip()
    return ""


def verify_on_startup():
    # Log only fixed diagnostic messages, never the credentials or response body.
    print("Android FCM validation:", setup_issue() or "passed (dry run)", flush=True)


def credentials():
    from google.oauth2.service_account import Credentials
    info = json.loads(service_account_json())
    if info["project_id"] != PROJECT or info["token_uri"] != "https://oauth2.googleapis.com/token":
        raise ValueError("Wrong project or token endpoint")
    return Credentials.from_service_account_info(info, scopes=["https://www.googleapis.com/auth/firebase.messaging"])


def setup_issue():
    if not service_account_json():
        return "Missing FCM_SERVICE_ACCOUNT_JSON on Render. Add the Firebase service account in Environment."
    try:
        credentials()
    except Exception:
        return "Check the service account JSON and Firebase project " + PROJECT
    try:
        response = requests.get("https://raw.githubusercontent.com/Aryan1684/noida-bus-tracker/android/2.1.18-private-38/Backend/mobile-config.json?revision=10", timeout=5)
        response.raise_for_status()
        if not re.fullmatch(r"AIza[A-Za-z0-9_-]{35}", response.json().get("firebase_android_client_key", "")):
            return "Missing firebase_android_client_key in Android mobile-config.json. Increase revision after adding it."
    except Exception:
        return "Cannot verify Android mobile-config.json. Refresh to try again."
    try:
        deliver(message(Alert(title="Configuration check", body="Validation only")), validate_only=True)
    except Exception:
        return "FCM verification failed. Check the Messaging API and the service account's send permission."
    return ""


class Message(Alert):
    id: UUID


def deliver(payload, *, validate_only=False):
    from google.auth.transport.requests import AuthorizedSession
    with AuthorizedSession(credentials()) as session:
        result = session.post(f"https://fcm.googleapis.com/v1/projects/{PROJECT}/messages:send",
                              json={"message": payload, "validate_only": validate_only}, timeout=12)
        result.raise_for_status()
        return validate_only or bool(result.json().get("name"))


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
    issue = setup_issue()
    db._init_db()
    with closing(db._connect()) as conn:
        history(conn)
        rows = conn.execute("SELECT created,title,body,status FROM push_history ORDER BY created DESC LIMIT 10")
        return {"configured": not issue, "setup_issue": issue, "history": [dict(zip(("created","title","body","status"), r)) for r in rows],
                "permissions": permissions(conn)}


@router.post("/api/admin/push")
def send(msg: Message, x_admin_token: str | None = Header(None)):
    authorize(x_admin_token)
    return submit(msg)


def submit(msg: Message, *, outage=False):
    if not msg.title.strip() or not msg.body.strip():
        raise HTTPException(422, "Title and message required")
    try:
        payload = message(msg)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    if outage:
        payload["android"].update(ttl="120s", collapse_key="gps_outage")
    issue = setup_issue()
    if issue:
        raise HTTPException(503, issue)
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
