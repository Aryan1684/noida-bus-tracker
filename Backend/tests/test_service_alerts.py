from unittest import TestCase
from services.push_alerts import Alert, message
from services.analytics_service import notification_counts

class TestAlerts(TestCase):
    def test_multilingual_distinct_messages(self):
        alert = Alert(title="🚌 बस",body="सेवा शुरू 🎉",silent=True)
        a,b = message(alert),message(alert)
        assert a["data"]["id"] != b["data"]["id"]
        assert a["data"]["title"] == alert.title
        assert a["data"]["silent"] == "true"
        assert "collapse_key" not in a["android"]

    def test_expiration(self):
        alert = Alert(title="Bus",body="Soon",kind="countdown",deadline=1010)
        assert message(alert,1000)["android"]["ttl"] == "10s"
        with self.assertRaises(ValueError):
            message(alert,1010)

    def test_permissions(self):
        rows = [{"visitor_id":i,"metadata":{"permission_status":s}} for i,s in
                [(1,"allowed"),(2,"denied"),(1,"revoked"),(3,"later"),(2,"denied"),(4,"allowed"),(5,"bogus")]]
        assert notification_counts(rows)==dict(allowed=1,denied=1,revoked=1,later=1,unasked=0)

    def test_payload_limits(self):
        with self.assertRaises(ValueError):
            message(Alert(title="hi",body="🚌"*599))
        with self.assertRaises(ValueError):
            message(Alert(title="hi",body="body",kind="progress"))
        assert message(Alert(title="hi",body="body",kind="progress",progress=0))["data"]["progress"]=="0"
        assert message(Alert(title="hi",body="a\nb",kind="list",version="2.1.26"))["data"]["version"]=="2.1.26"
