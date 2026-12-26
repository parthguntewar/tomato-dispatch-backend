"""Paced evaluation load test. Requires read access to the server's SQLite file."""
import argparse
import concurrent.futures
import hashlib
import hmac
import json
import math
import os
from pathlib import Path
import sqlite3
import threading
import time
import urllib.error
import urllib.request
import uuid

class ApiError(Exception):
    def __init__(self, status, body):
        self.status = status
        super().__init__(str(status)+" "+body[:300])

class Client:
    def __init__(self, url):
        self.url = url.rstrip("/")
        self.lock = threading.Lock()
        self.latencies = []
        self.errors = []
        self.late = 0
        self.server_errors = 0

    def request(self, path, body=None, token=None, headers=None, late_probe=False):
        raw = json.dumps(body,separators=(",",":")).encode() if body is not None else None
        h = {"Content-Type":"application/json"} | (headers or {})
        if token:
            h["Authorization"] = "Bearer "+token
        req = urllib.request.Request(self.url+path,data=raw,headers=h)
        start = time.perf_counter()
        try:
            with urllib.request.urlopen(req,timeout=20) as res:
                data = res.read()
                return json.loads(data) if "application/json" in res.headers.get("Content-Type","") else data.decode()
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")
            with self.lock:
                if late_probe and e.code == 409:
                    self.late += 1
                else:
                    self.errors.append(path+" "+str(e.code)+" "+detail[:100])
                if e.code >= 500:
                    self.server_errors += 1
            raise ApiError(e.code,detail) from e
        except OSError as e:
            with self.lock:
                self.errors.append(path+" "+type(e).__name__+": "+str(e))
            raise
        finally:
            with self.lock:
                self.latencies.append((time.perf_counter()-start)*1000)

def audit(db_path, ids):
    """Read committed event history to detect transient violations as well as final state."""
    uri = Path(db_path).resolve().as_uri()+"?mode=ro"
    c = sqlite3.connect(uri,uri=True,timeout=10)
    c.row_factory = sqlite3.Row
    try:
        c.execute("BEGIN")
        if not ids:
            return {"created":0,"delivered":0,"stuck":0,"double_assignments":0,"capacity_violations":0}
        marks = ",".join("?" for _ in ids)
        rows = c.execute("SELECT id,status FROM orders WHERE id IN ("+marks+")",ids).fetchall()
        if len(rows) != len(ids):
            raise RuntimeError("Audit database does not contain all orders from this run")
        caps = {r["id"]:r["capacity"] for r in c.execute("SELECT id,capacity FROM actors WHERE role='rider'")}
        events = c.execute("SELECT order_id,kind,data FROM events WHERE order_id IN ("+marks+
                           ") AND kind IN ('assignment','status') ORDER BY seq",ids)
        seen = {}
        active = {}
        doubles = violations = 0
        for e in events:
            oid, data = e["order_id"], json.loads(e["data"])
            if e["kind"] == "assignment":
                rid = data["rider_id"]
                if oid in seen:
                    doubles += 1
                seen[oid] = rid
                active[oid] = rid
                if sum(x==rid for x in active.values()) > caps[rid]:
                    violations += 1
            elif data.get("status") in ("DELIVERED","CANCELLED"):
                active.pop(oid,None)
        delivered = sum(r["status"]=="DELIVERED" for r in rows)
        return {"created":len(rows),"delivered":delivered,"stuck":len(rows)-delivered,
                "double_assignments":doubles,"capacity_violations":violations}
    finally:
        c.close()

def percentile(values, p):
    return round(values[max(0,math.ceil(len(values)*p)-1)],2) if values else None

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--url",default="http://127.0.0.1:8000")
    p.add_argument("--db",default="data/tomato.db",help="Server SQLite file, opened read-only for auditing")
    p.add_argument("--orders",type=int,default=300)
    p.add_argument("--riders",type=int,default=100)
    p.add_argument("--duration",type=float,default=120,help="Seconds over which orders are created")
    p.add_argument("--grace",type=float,default=90,help="Drain time after creation")
    args = p.parse_args()
    if min(args.orders,args.riders,args.duration,args.grace) <= 0:
        p.error("All counts and durations must be positive")
    if not Path(args.db).is_file():
        p.error("The server database must exist for the assignment audit")
    client = Client(args.url)
    health = client.request("/health")
    docs = client.request("/docs")
    docs_ok = isinstance(docs,str) and "swagger" in docs.lower()
    if not health.get("ok") or not docs_ok:
        raise RuntimeError("Health or docs check failed")
    actors = client.request("/api/eval/actors",{"riders":args.riders,"restaurants":1,"customers":1,
                          "near":{"lat":51.5,"lng":-0.12},"rider_capacity":2})
    rest, customer = actors["restaurants"][0], actors["customers"][0]
    secret = os.getenv("PAYMENT_WEBHOOK_SECRET","whsec_aiopen_r2_test")
    run = uuid.uuid4().hex
    stop = threading.Event()
    lock = threading.Lock()
    ids, completed, failures = [], set(), []
    held = []

    def record_failure(e):
        with lock:
            failures.append(str(e))

    def create(i):
        o = client.request("/api/orders",{"restaurant_id":rest["id"],"total":1200,
                 "delivery_location":{"lat":51.505,"lng":-0.12}},customer["token"],
                 {"Idempotency-Key":run+"-"+str(i)})
        oid = o["id"]
        with lock:
            ids.append(oid)
        body = {"id":run+"-pay-"+str(i),"type":"payment.succeeded","data":{"order_id":oid,"amount":1200}}
        raw = json.dumps(body,separators=(",",":")).encode()
        t = str(int(time.time()))
        sig = hmac.new(secret.encode(),t.encode()+b"."+raw,hashlib.sha256).hexdigest()
        client.request("/api/payments/webhook",body,headers={"X-Signature":"t="+t+",v1="+sig})
        for status in ("ACCEPTED","READY"):
            client.request("/api/orders/"+oid+"/status",{"status":status},rest["token"])

    def deliver(oid, rider):
        try:
            time.sleep(1)
            for status in ("PICKED_UP","DELIVERED"):
                client.request("/api/orders/"+oid+"/status",{"status":status},rider["token"])
            with lock:
                completed.add(oid)
        except Exception as e:
            record_failure(e)

    def ride(i, rider, delivery_pool):
        base = "/api/riders/"+rider["id"]
        due = time.monotonic()+i*5/args.riders
        pending_probe = None
        while not stop.wait(max(0,due-time.monotonic())):
            try:
                phase = time.monotonic()/20+i
                client.request(base+"/location",{"lat":51.5+0.001*math.sin(phase),
                               "lng":-0.12+0.001*math.cos(phase)},rider["token"])
                if pending_probe and time.monotonic() >= pending_probe[1]:
                    try:
                        client.request(base+"/offers/"+pending_probe[0]+"/accept",{},rider["token"],late_probe=True)
                        record_failure("Expired offer was accepted")
                    except ApiError as e:
                        if e.status != 409:
                            record_failure(e)
                    pending_probe = None
                for offer in client.request(base+"/offers",token=rider["token"])["offers"]:
                    with lock:
                        if not held:
                            held.append(offer["offer_id"])
                            pending_probe = (offer["offer_id"],time.monotonic()+31)
                        skip = offer["offer_id"] == held[0]
                    if skip:
                        continue
                    try:
                        client.request(base+"/offers/"+offer["offer_id"]+"/accept",{},rider["token"])
                        delivery_pool.submit(deliver,offer["order_id"],rider)
                    except Exception as e:
                        record_failure(e)
            except Exception as e:
                record_failure(e)
            due += 5
            if due < time.monotonic():
                due = time.monotonic()

    started = time.monotonic()
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.riders) as riders, \
         concurrent.futures.ThreadPoolExecutor(max_workers=24) as creators, \
         concurrent.futures.ThreadPoolExecutor(max_workers=16) as deliveries:
        riders_f = [riders.submit(ride,i,r,deliveries) for i,r in enumerate(actors["riders"])]
        created_f = []
        try:
            for i in range(args.orders):
                time.sleep(max(0,started+i*args.duration/args.orders-time.monotonic()))
                created_f.append(creators.submit(create,i))
            for f in created_f:
                try:
                    f.result()
                except Exception as e:
                    record_failure(e)
            deadline = started+args.duration+args.grace
            while time.monotonic()<deadline:
                with lock:
                    done = len(completed)==args.orders
                with client.lock:
                    probed = client.late > 0
                if done and probed:
                    break
                time.sleep(0.5)
        finally:
            stop.set()
        for f in riders_f:
            f.result()
    metrics = audit(args.db,ids)
    values = sorted(client.latencies)
    summary = {"target":{"riders":args.riders,"orders":args.orders,"creation_window_seconds":args.duration},
               "elapsed_seconds":round(time.monotonic()-started,2),**metrics,
               "late_acceptance_409":client.late,"api_requests":len(values),
               "api_latency_ms":{"p50":percentile(values,.50),"p95":percentile(values,.95),"p99":percentile(values,.99)},
               "http_5xx":client.server_errors,"unexpected_errors":len(client.errors),
               "worker_failures":len(failures),"health_ok":bool(health.get("ok")),"docs_ok":docs_ok}
    print(json.dumps(summary,indent=2),flush=True)
    if client.errors or failures:
        print("Error samples:",json.dumps((client.errors+failures)[:10]),flush=True)
    if (metrics["created"]!=args.orders or metrics["stuck"] or metrics["double_assignments"]
        or metrics["capacity_violations"] or not client.late or client.errors or failures):
        raise SystemExit(1)

if __name__=="__main__":
    main()
