"""Public service bulletins. No device tokens or signing keys in the dashboard."""
import json
import os
import re
import time
import uuid
from typing import Literal
from pydantic import BaseModel, Field, ConfigDict

class Alert(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=90)
    body: str = Field(min_length=1, max_length=600)
    kind: Literal["text", "countdown", "list", "progress"] = "text"
    deadline: int | None = None
    progress: int | None = Field(default=None, ge=0, le=100)
    version: str | None = Field(default=None, pattern=r"^\d{1,4}\.\d{1,4}\.\d{1,4}$")
    silent: bool = False

def message(alert, now=None):
    now = int(time.time()) if now is None else now
    data = {"title": alert.title, "body": alert.body, "kind": alert.kind,
            "id": uuid.uuid4().hex, "silent": str(alert.silent).lower()}
    ttl = 86400
    if alert.kind == "countdown":
        ttl = (alert.deadline or 0) - now
        if not 1 <= ttl <= 28 * 86400:
            raise ValueError("Choose a future time within 28 days.")
        data["deadline"] = str(alert.deadline)
    if alert.kind == "progress":
        if alert.progress is None:
            raise ValueError("Enter progress from 0 to 100.")
        data["progress"] = str(alert.progress)
    if alert.version:
        data["version"] = alert.version
    payload = {"topic":"noida_service_updates", "data":data,
               "android":{"priority":"normal" if alert.silent else "high","ttl":f"{ttl}s"}}
    if len(json.dumps(payload, ensure_ascii=False).encode()) > 2000:
        raise ValueError("Shorten this message to fit the Firebase topic limit.")
    return payload

def send(payload):
    from google.auth import default
    from google.auth.transport.requests import AuthorizedSession
    project = os.environ.get("FCM_PROJECT_ID","")
    if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]",project):
        raise RuntimeError("Missing Firebase project")
    credentials,_ = default(scopes=["https://www.googleapis.com/auth/firebase.messaging"])
    with AuthorizedSession(credentials) as client:
        result = client.post(f"https://fcm.googleapis.com/v1/projects/{project}/messages:send",
                             json={"message":payload},timeout=12)
        result.raise_for_status()
        return result.json()["name"]
