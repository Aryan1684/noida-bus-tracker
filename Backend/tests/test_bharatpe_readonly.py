import unittest
from datetime import datetime, date
from unittest.mock import patch
from services import bharatpe_readonly as b

class ReadonlyTests(unittest.TestCase):
    def setUp(self):
        self.now=datetime(2026,12,13,14,tzinfo=b.IST)
        self.day=date(2026,12,13)
        self.row={"type":"PAYMENT_RECV","status":"SUCCESS","bankReferenceNo":"012345678901","amount":"50.00","paymentTimestamp":int(self.now.timestamp()*1000)}
    def match(self, rows):
        return b.match_transaction({"status":True,"message":"SUCCESS","data":{"transactions":rows}},"012345678901","50",self.day,self.now)
    def test_exact_success(self):
        self.assertEqual(self.match([self.row])["state"],"matched")
    def test_fail_closed(self):
        for change in ({"amount":"50.01"},{"status":"PENDING"},{"type":"PAYMENT_SENT"},{"paymentTimestamp":1},{"paymentTimestamp":str(self.row["paymentTimestamp"])}):
            self.assertEqual(self.match([{**self.row,**change}])["state"],"review")
        self.assertEqual(self.match([self.row,self.row])["state"],"review")
        self.assertEqual(self.match([])["state"],"not_found")
        with self.assertRaises(b.LookupUnavailable):
            b.match_transaction({"status":False},"012345678901","50",self.day,self.now)
    def test_disabled(self):
        with patch.dict("os.environ",{"BHARATPE_READONLY_ENABLED":"false"}):
            self.assertIsNone(b.config())
            with self.assertRaises(b.LookupUnavailable):
                b.lookup("012345678901","50",self.day)
    def test_amount(self):
        for a in ("nan","Infinity","0","-1","2.001"):
            self.assertIsNone(b.parse_amount(a))
