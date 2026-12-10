"""Independent admin email delivery fallback. No feedback messages stored or logged."""
import os
import requests

def _config():
    return tuple((os.getenv(key) or "").strip() for key in
                 ("RESEND_API_KEY", "FEEDBACK_FROM_EMAIL", "FEEDBACK_ADMIN_EMAIL"))

def configured():
    return all(_config())

def send_admin_feedback(reference, rating, category, message, submitted_at=None):
    key, sender, recipient = _config()
    if not all((key, sender, recipient)):
        print("Feedback admin email fallback not configured", flush=True)
        return False
    try:
        response = requests.post(
            "https://api.resend.com/emails",
            headers={"Authorization": "Bearer " + key, "Content-Type": "application/json",
                     "Idempotency-Key": "noida-feedback/" + reference},
            json={"from": sender, "to": [recipient], "subject": "Noida Bus Tracker - Feedback",
                  "text": f"Reference: {reference}\nRating: {rating}\nCategory: {category}\nTime: {submitted_at or ''}\n\n{message}"},
            timeout=8,
        )
        data = response.json()
        if response.ok and isinstance(data, dict) and isinstance(data.get("id"), str) and data["id"]:
            return True
        print("Feedback admin email provider rejected submission: HTTP " + str(response.status_code), flush=True)
    except (requests.RequestException, ValueError) as error:
        print("Feedback admin email transport failure: " + type(error).__name__, flush=True)
    return False
