"""Generate a local, amount-free UPI QR from operator-provided recipient details."""
import re
from urllib.parse import urlencode, quote
import io
import qrcode
from qrcode.image.svg import SvgPathImage

def payment_uri(upi_id, name):
    upi_id, name = upi_id.strip(), name.strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]{2,100}@[A-Za-z0-9.-]{2,64}", upi_id) or not name or len(name)>100 or any(ord(c)<32 for c in name):
        return None
    return "upi://pay?" + urlencode({"pa":upi_id, "pn":name, "cu":"INR", "tn":"Noida Bus Tracker support"}, quote_via=quote)

def make_qr(upi_id, name):
    uri = payment_uri(upi_id, name)
    if uri is None:
        return None
    code = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=8, border=4, image_factory=SvgPathImage)
    code.add_data(uri)
    code.make(fit=True)
    out=io.BytesIO()
    code.make_image().save(out)
    return out.getvalue()
