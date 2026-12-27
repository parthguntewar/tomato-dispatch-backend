import json
import logging
import math
import os
import re
import threading
import time
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

from .db import Database
from .docs import HTML, spec
from .security import verify, signature_ok
from .service import Service, Error, fail, normalize_email, order, authorize_order
from .ui import ASSETS, asset

CSP_STRICT = (
    "default-src 'self'; script-src 'self'; style-src 'self'; "
    "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; "
    "base-uri 'self'; form-action 'self'; object-src 'none'"
)
CSP_UI = (
    "default-src 'self'; script-src 'self' https://unpkg.com; "
    "style-src 'self' https://unpkg.com; "
    "img-src 'self' data: https://tile.openstreetmap.org https://*.tile.openstreetmap.org; "
    "connect-src 'self' https://router.project-osrm.org; "
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'"
)
CSP_DOCS = (
    "default-src 'self'; script-src 'self' https://unpkg.com 'unsafe-inline'; "
    "style-src 'self' https://unpkg.com 'unsafe-inline'; "
    "img-src 'self' data: https://unpkg.com; connect-src 'self'; "
    "frame-ancestors 'none'; base-uri 'self'; object-src 'none'"
)

class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 256

    def check_bucket(self, key, rate, burst):
        now = time.monotonic()
        with self.limit_lock:
            tokens, last = self.buckets.pop(key, (burst, now))
            tokens = min(burst, tokens + (now - last) * rate)
            ok = tokens >= 1
            remaining = tokens - 1 if ok else tokens
            self.buckets[key] = (remaining, now)
            if len(self.buckets) > 10000:
                self.buckets.popitem(last=False)
            retry_after = 0 if ok else max(1, math.ceil((1 - remaining) / rate))
            return ok, retry_after

    def allow_request(self, ip, path):
        if path in ("/health", "/docs", "/openapi.json", "/", "/ui") or path.startswith("/ui/"):
            return True, 0
        if path == "/api/auth/login":
            return self.check_bucket(("login_ip", ip), 5 / 60, 5)
        if path == "/api/auth/register":
            return self.check_bucket(("register_ip", ip), 10 / 60, 10)
        rate, burst = (1, 10) if path == "/api/eval/actors" else (300, 600)
        return self.check_bucket((ip, rate), rate, burst)

    def allow_login_email(self, email):
        key = ("login_email", (email or "")[:254])
        return self.check_bucket(key, 5 / 60, 5)

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        logging.info("%s %s", self.client_address[0], fmt % args)

    def client_ip(self):
        forwarded = self.headers.get("X-Forwarded-For", "")
        if forwarded:
            first = forwarded.split(",", 1)[0].strip()
            if first:
                return first[:128]
        return self.client_address[0]

    def write_security_headers(self, path=None):
        req_path = path if path is not None else urlsplit(getattr(self, "path", "/")).path
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        ref_policy = "strict-origin-when-cross-origin" if req_path in ("/", "/ui") else "no-referrer"
        self.send_header("Referrer-Policy", ref_policy)
        csp = CSP_DOCS if req_path == "/docs" else CSP_UI if req_path in ("/", "/ui") else CSP_STRICT
        self.send_header("Content-Security-Policy", csp)
        proto = self.headers.get("X-Forwarded-Proto", "").split(",", 1)[0].strip().lower() if self.headers else ""
        if proto == "https":
            self.send_header("Strict-Transport-Security", "max-age=31536000; includeSubDomains")

    def send(self, status, data, content_type="application/json", headers=None, head_only=False):
        raw = json.dumps(data,separators=(",",":")).encode() if content_type=="application/json" else data.encode()
        self.send_response(status)
        self.send_header("Content-Type",content_type)
        self.send_header("Content-Length",str(len(raw)))
        self.send_header("Cache-Control","no-store")
        has_unread_body = (
            not getattr(self, "_body_read", False)
            and self.headers is not None
            and (self.headers.get("Content-Length", "0") != "0" or bool(self.headers.get("Transfer-Encoding")))
        )
        if has_unread_body:
            self.close_connection = True
            self.send_header("Connection", "close")
        self.write_security_headers()
        for key, value in (headers or {}).items():
            self.send_header(key, str(value))
        self.end_headers()
        if not head_only:
            self.wfile.write(raw)

    def send_error(self, code, message=None, explain=None):
        text = message or self.responses.get(code, ("Error",))[0]
        error_code = "not_implemented" if code == 501 else "method_not_allowed" if code == 405 else "bad_request" if code == 400 else "http_error"
        self.send(code, {"error": {"code": error_code, "message": text}},
                  head_only=(getattr(self, "command", "") == "HEAD"))

    def principal(self):
        h = self.headers.get("Authorization","")
        p = verify(self.server.jwt_secret,h[7:]) if h.startswith("Bearer ") else None
        if not p:
            fail(401,"unauthorized","Valid bearer token required")
        return p

    def raw_body(self):
        try:
            n = int(self.headers.get("Content-Length","0"))
        except ValueError:
            fail(400,"invalid_input","Invalid Content-Length")
        if n < 0 or n > 1048576:
            fail(413,"too_large","Request body too large")
        raw = self.rfile.read(n)
        self._body_read = True
        return raw

    def parse_json(self, raw):
        try:
            obj = json.loads(raw)
            if not isinstance(obj,dict):
                raise ValueError()
            return obj
        except (ValueError,UnicodeError):
            fail(400,"invalid_input","A JSON object is required")

    def body(self):
        raw = self.raw_body()
        return self.parse_json(raw), raw

    def do_GET(self):
        self.handle_request("GET")

    def do_HEAD(self):
        self.handle_request("HEAD")

    def do_POST(self):
        self.handle_request("POST")

    def do_PUT(self):
        self.handle_request("PUT")

    def do_PATCH(self):
        self.handle_request("PATCH")

    def do_DELETE(self):
        self.handle_request("DELETE")

    def do_OPTIONS(self):
        self.handle_request("OPTIONS")

    def handle_request(self, method):
        self._body_read = False
        try:
            path = urlsplit(self.path).path
            allowed, retry_after = self.server.allow_request(self.client_ip(), path)
            if not allowed:
                fail(429, "rate_limited", "Too many requests", {"Retry-After": str(retry_after)})
            self.route(method, path)
        except Error as e:
            self.send(e.status, {"error": {"code": e.code, "message": e.message}},
                      headers=e.headers, head_only=(method == "HEAD"))
        except (BrokenPipeError,ConnectionResetError):
            pass
        except Exception:
            logging.exception("Request failed")
            try:
                self.send(500, {"error": {"code": "internal_error", "message": "Internal server error"}},
                          head_only=(method == "HEAD"))
            except OSError:
                pass

    def route(self, method, path):
        s = self.server.service
        decoded_path = unquote(path)
        if ".." in path or "\\" in path or ".." in decoded_path or "\\" in decoded_path or "\x00" in decoded_path:
            fail(400, "invalid_input", "Invalid path")
        if method in ("GET", "HEAD") and path == "/health":
            return self.send(200, {"ok": True}, head_only=(method == "HEAD"))
        if method not in ("GET", "POST"):
            fail(405, "method_not_allowed", "Method not allowed")
        if method=="GET" and path in ASSETS:
            data, content_type = asset(path)
            return self.send(200,data,content_type)
        if method=="GET" and path=="/openapi.json":
            return self.send(200,spec())
        if method=="GET" and path=="/docs":
            return self.send(200,HTML,"text/html; charset=utf-8")
        if method=="POST" and path=="/api/auth/register":
            body,_ = self.body()
            return self.send(201,s.register_user(body))
        if method=="POST" and path=="/api/auth/login":
            body,_ = self.body()
            email = normalize_email(body.get("email"))
            if email:
                allowed, retry_after = self.server.allow_login_email(email)
                if not allowed:
                    fail(429, "rate_limited", "Too many login attempts", {"Retry-After": str(retry_after)})
            return self.send(200,s.login(body))
        if method=="GET" and path=="/api/auth/me":
            p = self.principal()
            return self.send(200,s.me(p))
        if method=="POST" and path=="/api/eval/actors":
            if not self.server.eval_enabled:
                fail(404,"not_found","Endpoint disabled")
            body,_ = self.body()
            return self.send(200,s.actors(body))
        if method=="POST" and path=="/api/payments/webhook":
            raw = self.raw_body()
            if not signature_ok(self.server.payment_secret,self.headers.get("X-Signature"),raw):
                fail(401,"invalid_signature","Invalid or expired payment signature")
            body = self.parse_json(raw)
            return self.send(200,s.payment(body))
        if method=="POST" and path=="/api/orders":
            p = self.principal()
            body,_ = self.body()
            return self.send(201,s.create(p,body,self.headers.get("Idempotency-Key")))
        m = re.fullmatch(r"/api/orders/([^/]+)(?:/(status|track))?",path)
        if m:
            oid, action = m.groups()
            p = self.principal()
            if method=="GET" and action in (None,"track"):
                with s.db.read() as c:
                    c.execute("BEGIN")
                    r = order(c,oid)
                    authorize_order(p,r)
                    if action=="track":
                        cursor = c.execute("SELECT coalesce(max(seq),0) FROM events WHERE order_id=?",(oid,)).fetchone()[0]
                        snap = s.tracking(c,oid)
                    else:
                        from .service import public
                        return self.send(200,public(r))
                return self.stream(s,oid,snap,cursor)
            if method=="POST" and action=="status":
                body,_ = self.body()
                return self.send(200,s.status(p,oid,body.get("status")))
        m = re.fullmatch(r"/api/riders/([^/]+)/(location|offers)(?:/([^/]+)/accept)?",path)
        if m:
            rid,action,fid = m.groups()
            p = self.principal()
            if method=="POST" and action=="location" and not fid:
                body,_ = self.body()
                return self.send(200,s.location(p,rid,body))
            if method=="GET" and action=="offers" and not fid:
                return self.send(200,s.offers(p,rid))
            if method=="POST" and action=="offers" and fid:
                # Consume an optional body to keep persistent connections aligned.
                if self.headers.get("Content-Length","0") != "0":
                    self.body()
                return self.send(200,s.accept(p,rid,fid))
        if method=="POST" and path in ("/api/support/ask","/api/admin/actors"):
            p = self.principal()
            body,_ = self.body()
            return self.send(200,s.support(p,body) if path.endswith("/ask") else s.register(p,body))
        fail(404,"not_found","Endpoint not found")

    def stream(self, s, oid, snap, snapshot_cursor):
        try:
            cursor = max(0,int(self.headers.get("Last-Event-ID","0")))
        except ValueError:
            fail(400,"invalid_input","Invalid Last-Event-ID")
        self.send_response(200)
        self.send_header("Content-Type","text/event-stream")
        self.send_header("Cache-Control","no-cache")
        self.send_header("Connection","close")
        self.send_header("X-Accel-Buffering","no")
        self.write_security_headers()
        self.end_headers()
        self.close_connection = True
        def emit(kind,data,seq=None):
            prefix = ("id: "+str(seq)+"\n") if seq is not None else ""
            self.wfile.write((prefix+"event: "+kind+"\ndata: "+json.dumps(data,separators=(",",":"))+"\n\n").encode())
            self.wfile.flush()
        emit("snapshot",snap)
        # A fresh subscriber needs only events created after its snapshot.
        replaying = cursor > 0
        if not replaying:
            cursor = snapshot_cursor
        is_terminal = snap.get("status") in ("DELIVERED", "CANCELLED")
        if is_terminal and not replaying:
            return
        heartbeat = time.monotonic()
        with s.db.read() as c:
            while True:
                saw_terminal = False
                rows = c.execute("SELECT * FROM events WHERE order_id=? AND seq>? ORDER BY seq LIMIT 100",(oid,cursor)).fetchall()
                for r in rows:
                    data = json.loads(r["data"])
                    emit(r["kind"], data, r["seq"])
                    cursor = r["seq"]
                    if r["kind"] == "status" and data.get("status") in ("DELIVERED", "CANCELLED"):
                        saw_terminal = True
                if saw_terminal:
                    return
                if is_terminal and len(rows) < 100:
                    return
                if len(rows) == 100:
                    continue
                if time.monotonic()-heartbeat >= 15:
                    self.wfile.write(b": heartbeat\n\n")
                    self.wfile.flush()
                    heartbeat = time.monotonic()
                if s.stop.wait(0.5):
                    return

def make_server(host="127.0.0.1",port=8000,db_path="data/tomato.db",jwt_secret="local-dev-jwt-change-me",
                payment_secret="whsec_aiopen_r2_test",eval_enabled=False):
    server = Server((host,port),Handler)
    server.limit_lock = threading.Lock()
    server.buckets = OrderedDict()
    server.service = Service(Database(db_path),jwt_secret,float(os.getenv("DISPATCH_RADIUS_METERS","5000")))
    server.jwt_secret = jwt_secret
    server.payment_secret = payment_secret
    server.eval_enabled = eval_enabled
    return server

def main():
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--host",default=os.getenv("HOST","127.0.0.1"))
    parser.add_argument("--port",type=int,default=int(os.getenv("PORT","8000")))
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO,format="%(asctime)s %(levelname)s %(message)s")
    production = os.getenv("ENVIRONMENT")=="production"
    jwt = os.getenv("JWT_SECRET","local-dev-jwt-change-me")
    payment = os.getenv("PAYMENT_WEBHOOK_SECRET","whsec_aiopen_r2_test")
    if production and (len(jwt)<32 or jwt=="local-dev-jwt-change-me" or not os.getenv("PAYMENT_WEBHOOK_SECRET")):
        raise SystemExit("Production requires JWT_SECRET (32+ characters) and PAYMENT_WEBHOOK_SECRET")
    server = make_server(args.host,args.port,os.getenv("DB_PATH","data/tomato.db"),jwt,payment,os.getenv("ENABLE_EVAL_ACTORS","").lower()=="true")
    worker = threading.Thread(target=server.service.worker,daemon=True)
    worker.start()
    logging.info("Listening on %s:%s",*server.server_address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.service.stop.set()
        worker.join(timeout=3)
        server.server_close()

if __name__=="__main__":
    main()
