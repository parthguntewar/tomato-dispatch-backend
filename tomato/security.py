import base64
import hashlib
import hmac
import json
import math
import os
import re
import time

B64URL_RE = re.compile(r"^[A-Za-z0-9_-]+$")
VALID_ROLES = ("customer", "restaurant", "rider", "admin")
SCRYPT_N = 16384
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_DKLEN = 32
SCRYPT_MAXMEM = 32 * 1024 * 1024

def encode(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()

def decode(s):
    if not isinstance(s, str) or not B64URL_RE.fullmatch(s):
        raise ValueError("Invalid base64url segment")
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))

def hash_password(password):
    salt = os.urandom(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_DKLEN,
        maxmem=SCRYPT_MAXMEM,
    )
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${encode(salt)}${encode(dk)}"

def verify_password(password, stored):
    try:
        if not isinstance(password, str) or not isinstance(stored, str):
            return False
        algo, n, r, p, salt_b64, dk_b64 = stored.split("$")
        if algo != "scrypt":
            return False
        salt = decode(salt_b64)
        expected = decode(dk_b64)
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=int(n),
            r=int(r),
            p=int(p),
            dklen=len(expected),
            maxmem=SCRYPT_MAXMEM,
        )
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError, UnicodeError):
        return False

# Precomputed once so login takes comparable scrypt work even when an email does not exist.
DUMMY_PASSWORD_HASH = hash_password(encode(os.urandom(18)))

def _is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)

def token(secret, sub, role, ttl=43200):
    now = int(time.time())
    head = encode(b'{"alg":"HS256","typ":"JWT"}')
    body = encode(json.dumps({"sub":sub,"role":role,"iat":now,"exp":now+ttl},separators=(",",":")).encode())
    msg = head + "." + body
    return msg + "." + encode(hmac.digest(secret.encode(), msg.encode(), "sha256"))

def verify(secret, value):
    try:
        if not isinstance(value, str):
            return None
        parts = value.split(".")
        if len(parts) != 3:
            return None
        a, b, s = parts
        header = json.loads(decode(a))
        if not isinstance(header, dict) or header.get("alg") != "HS256":
            return None
        if "typ" in header and header["typ"] != "JWT":
            return None
        if not hmac.compare_digest(decode(s), hmac.digest(secret.encode(), (a+"."+b).encode(), "sha256")):
            return None
        p = json.loads(decode(b))
        if not isinstance(p, dict):
            return None
        now = time.time()
        sub, role, iat, exp = p.get("sub"), p.get("role"), p.get("iat"), p.get("exp")
        if not isinstance(sub, str) or not sub or role not in VALID_ROLES:
            return None
        if not _is_number(iat) or not _is_number(exp):
            return None
        if iat > now + 60 or exp <= now or exp <= iat or (exp - iat) > 86400:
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
