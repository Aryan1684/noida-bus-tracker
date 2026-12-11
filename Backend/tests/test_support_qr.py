import unittest
from urllib.parse import urlparse,parse_qs
from services.support_qr import payment_uri,make_qr

class SupportQRTests(unittest.TestCase):
    def test_no_placeholder(self):
        for a,b in [("",""),("bad","Owner"),("name@bank",""),("name@bank&am=999","Owner")]:
            self.assertIsNone(make_qr(a,b))
    def test_amount_free_encoded(self):
        data=parse_qs(urlparse(payment_uri("sample@bank","A & B")).query)
        self.assertEqual(data["pa"],["sample@bank"])
        self.assertEqual(data["pn"],["A & B"])
        self.assertEqual(data["cu"],["INR"])
        self.assertNotIn("am",data)
        svg=make_qr("sample@bank","A & B")
        self.assertIn(b"<svg",svg)
    def test_public_endpoint_unconfigured(self):
        from unittest.mock import patch
        import main
        with patch.dict("os.environ",{"SUPPORT_UPI_ID":"","SUPPORT_UPI_NAME":""}):
            self.assertEqual(main.public_support_qr().status_code,404)
