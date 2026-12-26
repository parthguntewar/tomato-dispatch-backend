import base64
import hashlib
import hmac
import json
import time

def encode(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()

def decode(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))

def token(secret, sub, role, ttl=86400):
    head = encode(b'{"alg":"HS256","typ":"JWT"}')
    body = encode(json.dumps({"sub":sub,"role":role,"exp":int(time.time())+ttl},separators=(",",":")).encode())
    msg = head + "." + body
    return msg + "." + encode(hmac.digest(secret.encode(), msg.encode(), "sha256"))

def verify(secret, value):
    try:
        a,b,s = value.split(".")
        if not hmac.compare_digest(decode(s), hmac.digest(secret.encode(), (a+"."+b).encode(), "sha256")):
            return None
        if json.loads(decode(a)).get("alg") != "HS256":
            return None
        p = json.loads(decode(b))
        if p["exp"] <= time.time() or p["role"] not in ("customer","restaurant","rider","admin") or not isinstance(p["sub"],str):
            return None
        return p
    except (ValueError, KeyError, TypeError, UnicodeError):
        return None

def signature_ok(secret, header, raw, now=None):
    try:
        fields = {}
        for part in header.split(","):
            if not part.strip():
                continue
            key, val = part.split("=", 1)
            fields[key.strip()] = val.strip()
        stamp = int(fields["t"])
        if abs((time.time() if now is None else now)-stamp) > 300:
            return False
        expected = hmac.new(secret.encode(), str(stamp).encode()+b"."+raw, hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, fields["v1"])
    except (AttributeError, ValueError, KeyError, TypeError):
        return False
