import hashlib
import hmac
import http.client
import json
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

from tomato.security import encode, verify
from tomato.server import make_server


class AuthSecurityTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.server = make_server(port=0, db_path=self.tmp.name + "/test.db", eval_enabled=True)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = "http://127.0.0.1:" + str(self.server.server_port)
        self.s = self.server.service

    def tearDown(self):
        self.s.stop.set()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.tmp.cleanup()

    def req(self, path, method=None, body=None, token=None, headers=None):
        h = {"Content-Type": "application/json"} | (headers or {})
        if token:
            h["Authorization"] = "Bearer " + token
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(self.base + path, data=data, headers=h, method=method)
        try:
            with urllib.request.urlopen(request, timeout=10) as r:
                raw = r.read()
                ct = r.headers.get("Content-Type", "")
                parsed = json.loads(raw) if "application/json" in ct else raw.decode("utf-8")
                return r.status, dict(r.headers), parsed
        except urllib.error.HTTPError as e:
            raw = e.read()
            ct = e.headers.get("Content-Type", "")
            parsed = json.loads(raw) if "application/json" in ct else raw.decode("utf-8", "replace")
            return e.code, dict(e.headers), parsed

    def register(self, email, password="StrongPassword123!", role="customer", ip="198.51.100.1"):
        return self.req(
            "/api/auth/register",
            method="POST",
            body={"email": email, "password": password, "role": role},
            headers={"X-Forwarded-For": ip},
        )

    def login(self, email, password, ip="198.51.100.2"):
        return self.req(
            "/api/auth/login",
            method="POST",
            body={"email": email, "password": password},
            headers={"X-Forwarded-For": ip},
        )

    def test_register_login_me_and_scrypt_hash(self):
        code, _, reg = self.register("Alice@Example.com", "Sup3rSecretPass!", "customer", ip="198.51.100.10")
        self.assertEqual(code, 201)
        self.assertIn("token", reg)
        self.assertEqual(reg["user"]["email"], "alice@example.com")
        self.assertEqual(reg["user"]["role"], "customer")

        # Ensure plaintext password is never persisted and scrypt format is used.
        with self.s.db.read() as c:
            row = c.execute("SELECT password_hash, actor_id FROM users WHERE email=?", ("alice@example.com",)).fetchone()
        self.assertIsNotNone(row)
        self.assertTrue(row["password_hash"].startswith("scrypt$16384$8$1$"))
        self.assertNotIn("Sup3rSecretPass!", row["password_hash"])
        self.assertEqual(row["actor_id"], reg["user"]["actor_id"])

        # JWT carries hardened claims (sub, role, iat, exp).
        claims = verify(self.server.jwt_secret, reg["token"])
        self.assertIsNotNone(claims)
        self.assertEqual(claims["sub"], reg["user"]["actor_id"])
        self.assertEqual(claims["role"], "customer")
        self.assertIn("iat", claims)
        self.assertLessEqual(claims["exp"] - claims["iat"], 86400)

        code, _, log = self.login("alice@example.com", "Sup3rSecretPass!", ip="198.51.100.11")
        self.assertEqual(code, 200)
        self.assertEqual(log["user"]["id"], reg["user"]["id"])

        code, _, me = self.req("/api/auth/me", token=log["token"])
        self.assertEqual(code, 200)
        self.assertEqual(me["user"], reg["user"])

    def test_register_validation_duplicate_and_generic_login_errors(self):
        code, _, _ = self.register("bob@example.com", "ValidPass123", "customer", ip="198.51.100.20")
        self.assertEqual(code, 201)

        code, _, dup = self.register("BOB@example.com", "ValidPass123", "customer", ip="198.51.100.20")
        self.assertEqual(code, 409)
        self.assertEqual(dup["error"]["code"], "email_exists")

        code, _, admin_err = self.register("evil@example.com", "ValidPass123", "admin", ip="198.51.100.21")
        self.assertEqual(code, 403)
        self.assertEqual(admin_err["error"]["code"], "forbidden")

        code, _, short_pw = self.register("short@example.com", "1234567", "customer", ip="198.51.100.22")
        self.assertEqual(code, 400)
        self.assertEqual(short_pw["error"]["code"], "invalid_input")

        code, _, bad_email = self.register("not-an-email", "ValidPass123", "customer", ip="198.51.100.23")
        self.assertEqual(code, 400)
        self.assertEqual(bad_email["error"]["code"], "invalid_input")

        # Generic 401 message must match for wrong password and unknown email.
        c1, _, e1 = self.login("bob@example.com", "WrongPassword!", ip="198.51.100.24")
        c2, _, e2 = self.login("nobody@example.com", "WrongPassword!", ip="198.51.100.25")
        self.assertEqual((c1, c2), (401, 401))
        self.assertEqual(e1, e2)
        self.assertEqual(e1["error"]["code"], "invalid_credentials")

    def test_jwt_algorithm_confusion_and_missing_iat_rejected(self):
        # alg=none token must be rejected.
        none_head = encode(b'{"alg":"none","typ":"JWT"}')
        now = int(time.time())
        body = encode(json.dumps({"sub": "x", "role": "admin", "iat": now, "exp": now + 3600}).encode())
        none_tok = f"{none_head}.{body}."
        self.assertIsNone(verify(self.server.jwt_secret, none_tok))
        code, _, _ = self.req("/api/auth/me", token=none_tok)
        self.assertEqual(code, 401)

        # Signed HS256 token missing iat must be rejected.
        head = encode(b'{"alg":"HS256","typ":"JWT"}')
        no_iat_body = encode(json.dumps({"sub": "x", "role": "customer", "exp": now + 3600}).encode())
        msg = f"{head}.{no_iat_body}"
        sig = encode(hmac.digest(self.server.jwt_secret.encode(), msg.encode(), "sha256"))
        self.assertIsNone(verify(self.server.jwt_secret, f"{msg}.{sig}"))

        # Signed HS256 token with bool exp must be rejected.
        bool_body = encode(json.dumps({"sub": "x", "role": "customer", "iat": now, "exp": True}).encode())
        bmsg = f"{head}.{bool_body}"
        bsig = encode(hmac.digest(self.server.jwt_secret.encode(), bmsg.encode(), "sha256"))
        self.assertIsNone(verify(self.server.jwt_secret, f"{bmsg}.{bsig}"))

        # Missing token on /api/auth/me returns 401.
        code, _, _ = self.req("/api/auth/me")
        self.assertEqual(code, 401)

    def test_cross_user_authorization_and_spoofing_protection(self):
        _, _, c1 = self.register("cust1@example.com", "StrongPass1!", "customer", ip="198.51.100.31")
        _, _, c2 = self.register("cust2@example.com", "StrongPass1!", "customer", ip="198.51.100.32")
        _, _, r1 = self.register("rest1@example.com", "StrongPass1!", "restaurant", ip="198.51.100.33")
        _, _, r2 = self.register("rest2@example.com", "StrongPass1!", "restaurant", ip="198.51.100.34")
        _, _, d1 = self.register("rider1@example.com", "StrongPass1!", "rider", ip="198.51.100.35")
        _, _, d2 = self.register("rider2@example.com", "StrongPass1!", "rider", ip="198.51.100.36")

        # Client-supplied customer_id is ignored in favor of JWT sub.
        code, _, o = self.req(
            "/api/orders",
            method="POST",
            body={"customer_id": c2["user"]["actor_id"], "restaurant_id": r1["user"]["actor_id"], "total": 1500},
            token=c1["token"],
            headers={"Idempotency-Key": "authz-order-1"},
        )
        self.assertEqual(code, 201)
        self.assertEqual(o["customer_id"], c1["user"]["actor_id"])
        oid = o["id"]

        # Pay order.
        raw = json.dumps({"id": "pay-authz-1", "type": "payment.succeeded", "data": {"order_id": oid, "amount": 1500}}, separators=(",", ":")).encode()
        t = str(int(time.time()))
        sig = hmac.new(b"whsec_aiopen_r2_test", t.encode() + b"." + raw, hashlib.sha256).hexdigest()
        pay_req = urllib.request.Request(
            self.base + "/api/payments/webhook",
            data=raw,
            headers={"Content-Type": "application/json", "X-Signature": f"t={t},v1={sig}"},
        )
        with urllib.request.urlopen(pay_req, timeout=10) as res:
            self.assertEqual(res.status, 200)

        # Customer 2 cannot read, track, or ask AI support about Customer 1's order.
        self.assertEqual(self.req(f"/api/orders/{oid}", token=c2["token"])[0], 403)
        self.assertEqual(self.req(f"/api/orders/{oid}/track", token=c2["token"])[0], 403)
        self.assertEqual(self.req("/api/support/ask", method="POST", body={"order_id": oid, "question": "Where is my order?"}, token=c2["token"])[0], 403)

        # Restaurant 2 cannot transition Restaurant 1's order.
        self.assertEqual(self.req(f"/api/orders/{oid}/status", method="POST", body={"status": "ACCEPTED"}, token=r2["token"])[0], 403)

        # Restaurant 1 can accept & mark ready; dispatch offers to rider 1 or rider 2.
        self.assertEqual(self.req(f"/api/orders/{oid}/status", method="POST", body={"status": "ACCEPTED"}, token=r1["token"])[0], 200)
        self.assertEqual(self.req(f"/api/orders/{oid}/status", method="POST", body={"status": "READY"}, token=r1["token"])[0], 200)
        self.s.tick()

        # Cross-rider location & offers access denied.
        self.assertEqual(self.req(f"/api/riders/{d1['user']['actor_id']}/location", method="POST", body={"lat": 12.97, "lng": 77.59}, token=d2["token"])[0], 403)
        self.assertEqual(self.req(f"/api/riders/{d1['user']['actor_id']}/offers", token=d2["token"])[0], 403)

        # Find whichever rider got the offer and ensure the other rider cannot accept it.
        o1 = self.req(f"/api/riders/{d1['user']['actor_id']}/offers", token=d1["token"])[2]["offers"]
        o2 = self.req(f"/api/riders/{d2['user']['actor_id']}/offers", token=d2["token"])[2]["offers"]
        if o1:
            owner, other, fid = d1, d2, o1[0]["offer_id"]
        else:
            owner, other, fid = d2, d1, o2[0]["offer_id"]
        self.assertEqual(self.req(f"/api/riders/{owner['user']['actor_id']}/offers/{fid}/accept", method="POST", body={}, token=other["token"])[0], 403)
        self.assertEqual(self.req(f"/api/riders/{other['user']['actor_id']}/offers/{fid}/accept", method="POST", body={}, token=other["token"])[0], 404)

        # Non-admin cannot register actors via /api/admin/actors.
        self.assertEqual(self.req("/api/admin/actors", method="POST", body={"role": "rider", "location": {"lat": 12.97, "lng": 77.59}}, token=c1["token"])[0], 403)

    def test_security_headers_and_path_traversal(self):
        for path in ("/", "/health", "/api/auth/me"):
            _, headers, _ = self.req(path, headers={"X-Forwarded-Proto": "https"})
            self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")
            self.assertEqual(headers.get("X-Frame-Options"), "DENY")
            expected_ref = "strict-origin-when-cross-origin" if path == "/" else "no-referrer"
            self.assertEqual(headers.get("Referrer-Policy"), expected_ref)
            self.assertEqual(headers.get("Strict-Transport-Security"), "max-age=31536000; includeSubDomains")
            csp = headers.get("Content-Security-Policy", "")
            self.assertIn("frame-ancestors 'none'", csp)
            self.assertNotIn("unsafe-inline", csp)
            self.assertNotIn("unsafe-eval", csp)

        # / and /ui allow Leaflet, OSM tiles, and OSRM with no unsafe-inline/unsafe-eval.
        for ui_path in ("/", "/ui"):
            _, ui_headers, _ = self.req(ui_path, headers={"X-Forwarded-Proto": "https"})
            self.assertEqual(ui_headers.get("Referrer-Policy"), "strict-origin-when-cross-origin")
            ui_csp = ui_headers.get("Content-Security-Policy", "")
            self.assertIn("https://unpkg.com", ui_csp)
            self.assertIn("https://tile.openstreetmap.org", ui_csp)
            self.assertIn("https://router.project-osrm.org", ui_csp)
            self.assertIn("frame-ancestors 'none'", ui_csp)
            self.assertNotIn("unsafe-inline", ui_csp)
            self.assertNotIn("unsafe-eval", ui_csp)

        # API routes stay strictly locked to 'self' without external map hosts.
        _, api_headers, _ = self.req("/api/auth/me", headers={"X-Forwarded-Proto": "https"})
        self.assertNotIn("unpkg.com", api_headers.get("Content-Security-Policy", ""))
        self.assertNotIn("openstreetmap.org", api_headers.get("Content-Security-Policy", ""))

        # /docs keeps its Swagger UI allowance while preserving frame-ancestors 'none'.
        _, doc_headers, _ = self.req("/docs")
        self.assertIn("https://unpkg.com", doc_headers.get("Content-Security-Policy", ""))
        self.assertIn("frame-ancestors 'none'", doc_headers.get("Content-Security-Policy", ""))

        # Path traversal attempt must fail without reading source files.
        conn = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        try:
            conn.request("GET", "/ui/%2e%2e/db.py")
            res = conn.getresponse()
            body = res.read().decode("utf-8", "replace")
            self.assertIn(res.status, (400, 404))
            self.assertNotIn("CREATE TABLE", body)
        finally:
            conn.close()

    def test_login_rate_limits_per_ip_and_per_email(self):
        # Per-IP limit: 5 allowed, 6th returns 429 with Retry-After.
        for i in range(5):
            code, _, _ = self.login(f"ipuser{i}@example.com", "WrongPass!", ip="203.0.113.50")
            self.assertEqual(code, 401)
        code, headers, err = self.login("ipuser5@example.com", "WrongPass!", ip="203.0.113.50")
        self.assertEqual(code, 429)
        self.assertEqual(err["error"]["code"], "rate_limited")
        self.assertGreaterEqual(int(headers["Retry-After"]), 1)

        # Per-email limit across rotating IPs: 5 allowed, 6th returns 429 with Retry-After.
        for i in range(5):
            code, _, _ = self.login("target@example.com", "WrongPass!", ip=f"203.0.113.{60 + i}")
            self.assertEqual(code, 401)
        code, headers, err = self.login("target@example.com", "WrongPass!", ip="203.0.113.99")
        self.assertEqual(code, 429)
        self.assertEqual(err["error"]["code"], "rate_limited")
        self.assertGreaterEqual(int(headers["Retry-After"]), 1)


if __name__ == "__main__":
    unittest.main()
