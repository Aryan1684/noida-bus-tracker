"""Email-only feedback through Brevo. Do not log message content or addresses."""
import hashlib
import os
import threading
import time
from collections import deque
import requests

def _config():
    return tuple((os.getenv(key) or "").strip() for key in
                 ("BREVO_API_KEY", "FEEDBACK_FROM_EMAIL", "FEEDBACK_ADMIN_EMAIL"))

def configured():
    return all(_config())

def _send(key, sender, recipient, subject, body, reply_to=None, timeout=6):
    payload = {"sender":{"name":"Noida Bus Tracker","email":sender},
               "to":[{"email":recipient}],"subject":subject,"textContent":body}
    if reply_to:
        payload["replyTo"]={"email":reply_to}
    try:
        response = requests.post(
            "https://api.brevo.com/v3/smtp/email",
            headers={"api-key":key,"Accept":"application/json","Content-Type":"application/json"},
            json=payload, timeout=timeout,
        )
        data = response.json()
        if response.ok and isinstance(data, dict) and isinstance(data.get("messageId"), str) and data["messageId"]:
            return True
        print("Feedback email provider rejected submission: HTTP " + str(response.status_code), flush=True)
    except (requests.RequestException, ValueError) as error:
        print("Feedback email transport failure: " + type(error).__name__, flush=True)
    return False

def send_admin_feedback(reference, rating, category, message, submitted_at=None, reply_to=None):
    key, sender, recipient = _config()
    if not all((key, sender, recipient)):
        print("Feedback admin email fallback not configured", flush=True)
        return False
    body = (f"Reference: {reference}\nRating: {rating}\nCategory: {category}\nTime: {submitted_at or ''}\n"
            + (f"Reply to: {reply_to}\n" if reply_to else "") + f"\n{message}")
    return _send(key,sender,recipient,"Noida Bus Tracker - Feedback",body,reply_to)

def send_admin_report(bus_id, report_type, value="", note="", submitted_at=""):
    key, sender, recipient = _config()
    if not all((key, sender, recipient)):
        print("Bus report admin email fallback not configured", flush=True)
        return False
    body = (f"Bus ID: {bus_id}\nIssue: {report_type}\n"
            f"Details: {value or 'Not specified'}\n"
            f"Time: {submitted_at or 'Not specified'}\n"
            f"Additional note: {note or 'None'}")
    return _send(key, sender, recipient, "Noida Bus Tracker - Bus Report", body)

# Per-process anti-abuse limit: one acknowledgement per normalized recipient
# per 30 minutes and at most 20 attempts per rolling hour.
# No address retained in raw form.
class AcknowledgementGate:
    def __init__(self, clock=time.monotonic):
        self.clock=clock
        self.lock=threading.Lock()
        self.attempts=deque()
        self.recipients={}
    def claim(self,email):
        digest=hashlib.sha256(email.casefold().encode()).digest()
        with self.lock:
            now=self.clock()
            while self.attempts and now-self.attempts[0][0]>=3600:
                when,old=self.attempts.popleft()
                if self.recipients.get(old)==when:
                    self.recipients.pop(old,None)
            previous=self.recipients.get(digest)
            if (previous is not None and now-previous<1800) or len(self.attempts)>=20:
                return False
            self.attempts.append((now,digest))
            self.recipients[digest]=now
            return True

_ack_gate=AcknowledgementGate()

def send_acknowledgement(email,reference,trackable):
    key,sender,admin=_config()
    if not all((key,sender,admin)):
        return "unavailable"
    if not _ack_gate.claim(email):
        return "limited"
    # Fixed template only; never relay user-supplied message to arbitrary addresses.
    body=("Thank you for taking the time to share your feedback on Noida Bus Tracker.\n\n"
          "I've received your feedback and will review it as I continue improving this independent project. "
          "I may get in touch if I need more information.\n\n")
    if trackable:
        body+="Feedback reference: "+reference+"\nTrack its status: https://noidabus.netlify.app/community.html#"+reference+"\n\n"
    else:
        body+="Reference tracking is temporarily unavailable.\n\n"
    body+="If you did not submit feedback, you can ignore this email.\nBest regards,\nCreator of Noida Bus Tracker"
    return "accepted" if _send(key,sender,email,"Your feedback has been received | Noida Bus Tracker",body,admin,timeout=5) else "unavailable"
