import json
import logging
import os
import re
import threading
import time
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

from .db import Database
from .docs import HTML, spec
from .security import verify, signature_ok
from .service import Service, Error, fail, order, authorize_order
from .ui import ASSETS, asset

class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 256

    def allow_request(self, ip, path):
        now = time.monotonic()
        rate, burst = (1,10) if path=="/api/eval/actors" else (300,600)
        key = (ip,rate)
        with self.limit_lock:
            tokens, last = self.buckets.pop(key,(burst,now))
            tokens = min(burst,tokens+(now-last)*rate)
            ok = tokens >= 1
            self.buckets[key] = (tokens-1 if ok else tokens,now)
            if len(self.buckets)>10000:
                self.buckets.popitem(last=False)
            return ok

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        logging.info("%s %s", self.client_address[0], fmt % args)

    def send(self, status, data, content_type="application/json"):
        raw = json.dumps(data,separators=(",",":")).encode() if content_type=="application/json" else data.encode()
        self.send_response(status)
        self.send_header("Content-Type",content_type)
        self.send_header("Content-Length",str(len(raw)))
        self.send_header("Cache-Control","no-store")
        self.end_headers()
        self.wfile.write(raw)

    def principal(self):
        h = self.headers.get("Authorization","")
        p = verify(self.server.jwt_secret,h[7:]) if h.startswith("Bearer ") else None
        if not p:
            fail(401,"unauthorized","Valid bearer token required")
        return p

    def body(self):
        try:
            n = int(self.headers.get("Content-Length","0"))
            if n < 0 or n > 1048576:
                fail(413,"too_large","Request body too large")
            raw = self.rfile.read(n)
            obj = json.loads(raw)
            if not isinstance(obj,dict):
                raise ValueError()
            return obj,raw
        except (ValueError,UnicodeError):
            fail(400,"invalid_input","A JSON object is required")

    def do_GET(self):
        self.handle_request("GET")

    def do_POST(self):
        self.handle_request("POST")

    def handle_request(self, method):
        try:
            path = urlsplit(self.path).path
            if not self.server.allow_request(self.client_address[0],path):
                fail(429,"rate_limited","Too many requests")
            self.route(method,path)
        except Error as e:
            self.send(e.status,{"error":{"code":e.code,"message":e.message}})
        except (BrokenPipeError,ConnectionResetError):
            pass
        except Exception:
            logging.exception("Request failed")
            try:
                self.send(500,{"error":{"code":"internal_error","message":"Internal server error"}})
            except OSError:
                pass

    def route(self, method, path):
        s = self.server.service
        if method=="GET" and path in ASSETS:
            data, content_type = asset(path)
            return self.send(200,data,content_type)
        if method=="GET" and path=="/health":
            return self.send(200,{"ok":True})
        if method=="GET" and path=="/openapi.json":
            return self.send(200,spec())
        if method=="GET" and path=="/docs":
            return self.send(200,HTML,"text/html; charset=utf-8")
        if method=="POST" and path=="/api/eval/actors":
            if not self.server.eval_enabled:
                fail(404,"not_found","Endpoint disabled")
            body,_ = self.body()
            return self.send(200,s.actors(body))
        if method=="POST" and path=="/api/payments/webhook":
            body,raw = self.body()
            if not signature_ok(self.server.payment_secret,self.headers.get("X-Signature"),raw):
                fail(401,"invalid_signature","Invalid or expired payment signature")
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
        self.end_headers()
        self.close_connection = True
        def emit(kind,data,seq=None):
            prefix = ("id: "+str(seq)+"\n") if seq is not None else ""
            self.wfile.write((prefix+"event: "+kind+"\ndata: "+json.dumps(data,separators=(",",":"))+"\n\n").encode())
            self.wfile.flush()
        emit("snapshot",snap)
        # A fresh subscriber needs only events created after its snapshot.
        if not cursor:
            cursor = snapshot_cursor
        heartbeat = time.monotonic()
        while not s.stop.wait(0.5):
            with s.db.read() as c:
                rows = c.execute("SELECT * FROM events WHERE order_id=? AND seq>? ORDER BY seq LIMIT 100",(oid,cursor)).fetchall()
                for r in rows:
                    data = json.loads(r["data"])
                    if r["kind"]=="status":
                        data = s.tracking(c,oid) | data
                    emit(r["kind"],data,r["seq"])
                    cursor = r["seq"]
            if time.monotonic()-heartbeat >= 15:
                self.wfile.write(b": heartbeat\n\n")
                self.wfile.flush()
                heartbeat = time.monotonic()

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
