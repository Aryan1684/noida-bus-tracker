"""Experimental read-only merchant reconciliation. Off by default.
Community-documented schema, not an official BharatPe developer API.
Never log credentials or retain raw transaction responses.
"""
import os
import re
import threading
import time
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
import requests

ENDPOINT = "https://payments-tesseract.bharatpe.in/api/v1/merchant/transactions"
IST = timezone(timedelta(hours=5, minutes=30))
_lock = threading.Lock()
_last_request = 0.0

class LookupUnavailable(Exception):
    pass

def config():
    if os.getenv("BHARATPE_READONLY_ENABLED", "").lower() != "true":
        return None
    values = tuple(os.getenv(k, "").strip() for k in (
        "BHARATPE_MERCHANT_ID", "BHARATPE_SESSION_TOKEN", "BHARATPE_SESSION_COOKIE"))
    if not all(values) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", values[0]):
        return None
    if any(len(x) > 16384 or "\r" in x or "\n" in x for x in values):
        return None
    return values

def parse_amount(value):
    try:
        n = Decimal(str(value))
        if not n.is_finite() or n <= 0 or n > 100000 or n != n.quantize(Decimal("0.01")):
            return None
        return n.quantize(Decimal("0.01"))
    except (InvalidOperation, ValueError, TypeError):
        return None

def match_transaction(payload, reference, amount, payment_date, now=None):
    """Return evidence only; no ownership, receipt, or payment state mutation."""
    now = now or datetime.now(IST)
    expected = parse_amount(amount)
    if not re.fullmatch(r"[0-9]{12}", reference) or expected is None:
        raise ValueError("Invalid reference or amount")
    if not isinstance(payload, dict) or payload.get("status") is not True or payload.get("message") != "SUCCESS":
        raise LookupUnavailable("Provider session unavailable")
    data = payload.get("data")
    rows = data.get("transactions") if isinstance(data, dict) else None
    if not isinstance(rows, list) or len(rows) > 10000 or any(not isinstance(t, dict) for t in rows):
        raise LookupUnavailable("Provider response changed")
    matches = [t for t in rows if isinstance(t.get("bankReferenceNo"), str) and t["bankReferenceNo"] == reference]
    if not matches:
        return {"state": "not_found", "message": "Reference not found in returned records. Check merchant history manually."}
    if len(matches) != 1:
        return {"state": "review", "message": "Multiple records for reference. Manual review required."}
    t = matches[0]
    if t.get("type") != "PAYMENT_RECV" or t.get("status") != "SUCCESS":
        return {"state": "review", "message": "Record is not an explicitly successful incoming payment."}
    if parse_amount(t.get("amount")) != expected:
        return {"state": "review", "message": "Amount differs from claim."}
    stamp = t.get("paymentTimestamp")
    if type(stamp) is not int:
        return {"state": "review", "message": "Invalid payment timestamp."}
    try:
        observed = datetime.fromtimestamp(stamp / 1000, IST)
    except (ValueError, OverflowError, OSError):
        return {"state": "review", "message": "Invalid payment timestamp."}
    if observed.date() != payment_date or observed > now + timedelta(minutes=2):
        return {"state": "review", "message": "Payment date differs or timestamp is in the future."}
    return {"state": "matched", "reference": reference, "amount": str(expected),
            "date": observed.date().isoformat(),
            "message": "Matching successful incoming merchant record found. Check for previous acknowledgement or reversal before confirming."}

def lookup(reference, amount, payment_date):
    global _last_request
    creds = config()
    if creds is None:
        raise LookupUnavailable("Read-only merchant connection is not configured")
    today = datetime.now(IST).date()
    if not isinstance(payment_date, date) or not today - timedelta(days=7) <= payment_date <= today:
        raise ValueError("Date must be within the last seven days")
    if not re.fullmatch(r"[0-9]{12}", reference) or parse_amount(amount) is None:
        raise ValueError("Invalid reference or amount")
    # One authenticated lookup at a time, with a conservative global cooldown.
    if not _lock.acquire(blocking=False):
        raise LookupUnavailable("Another merchant lookup is running; retry later")
    try:
        if time.monotonic() - _last_request < 15 and _last_request:
            raise LookupUnavailable("Merchant lookup cooldown; retry in 15 seconds")
        _last_request = time.monotonic()
        merchant_id, session_token, session_cookie = creds
        try:
            with requests.get(ENDPOINT, params={"module":"PAYMENT_QR","merchantId":merchant_id,
                    "sDate":payment_date.isoformat(),"eDate":(payment_date+timedelta(days=1)).isoformat()},
                    headers={"token":session_token,"Cookie":session_cookie,"Accept":"application/json"},
                    timeout=(3, 8), allow_redirects=False, stream=True) as response:
                if response.status_code != 200:
                    raise LookupUnavailable("Merchant session unavailable or endpoint rejected request")
                raw = bytearray()
                for chunk in response.iter_content(chunk_size=16384):
                    raw.extend(chunk)
                    if len(raw) > 2_000_000:
                        raise LookupUnavailable("Merchant response exceeded size limit")
                import json
                payload = json.loads(raw)
        except (requests.RequestException, ValueError, UnicodeError):
            raise LookupUnavailable("Merchant lookup unavailable; use manual reconciliation") from None
        return match_transaction(payload, reference, amount, payment_date)
    finally:
        _lock.release()
