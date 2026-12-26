"""Exercise a running evaluation deployment with moving riders and paid orders."""
import argparse
import concurrent.futures
import hashlib
import hmac
import json
import math
import os
import time
import urllib.error
import urllib.request
import uuid

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--url",default="http://127.0.0.1:8000")
    p.add_argument("--orders",type=int,default=200)
    p.add_argument("--riders",type=int,default=100)
    p.add_argument("--timeout",type=int,default=180)
    args = p.parse_args()
    secret = os.getenv("PAYMENT_WEBHOOK_SECRET","whsec_aiopen_r2_test")
    run = uuid.uuid4().hex
    def request(path,body=None,token=None,headers=None):
        raw = json.dumps(body,separators=(",",":")).encode() if body is not None else None
        h = {"Content-Type":"application/json"} | (headers or {})
        if token:
            h["Authorization"] = "Bearer "+token
        req = urllib.request.Request(args.url+path,data=raw,headers=h)
        try:
            with urllib.request.urlopen(req,timeout=20) as res:
                return json.load(res)
        except urllib.error.HTTPError as e:
            raise RuntimeError(str(e.code)+" "+e.read().decode()) from e
    actors = request("/api/eval/actors",{"riders":args.riders,"restaurants":1,"customers":1,
                     "near":{"lat":51.5,"lng":-0.12},"rider_capacity":2})
    restaurant, customer = actors["restaurants"][0],actors["customers"][0]
    def create(i):
        o = request("/api/orders",{"restaurant_id":restaurant["id"],"total":1200,
                    "delivery_location":{"lat":51.505,"lng":-0.12}},customer["token"],
                    {"Idempotency-Key":run+"-"+str(i)})
        body = {"id":run+"-pay-"+str(i),"type":"payment.succeeded","data":{"order_id":o["id"],"amount":1200}}
        raw = json.dumps(body,separators=(",",":")).encode()
        stamp = str(int(time.time()))
        sig = hmac.new(secret.encode(),stamp.encode()+b"."+raw,hashlib.sha256).hexdigest()
        request("/api/payments/webhook",body,headers={"X-Signature":"t="+stamp+",v1="+sig})
        for state in ("ACCEPTED","READY"):
            request("/api/orders/"+o["id"]+"/status",{"status":state},restaurant["token"])
        return o["id"]
    start = time.monotonic()
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        ids = list(pool.map(create,range(args.orders)))
    print("Created",len(ids),"orders in",round(time.monotonic()-start,2),"seconds")
    completed = set()
    def visit(pair):
        i,r = pair
        base = "/api/riders/"+r["id"]
        phase = time.monotonic()/20+i
        request(base+"/location",{"lat":51.5+0.001*math.sin(phase),"lng":-0.12+0.001*math.cos(phase)},r["token"])
        for offer in request(base+"/offers",token=r["token"])["offers"]:
            try:
                request(base+"/offers/"+offer["offer_id"]+"/accept",{},r["token"])
                oid = offer["order_id"]
                for status in ("PICKED_UP","DELIVERED"):
                    request("/api/orders/"+oid+"/status",{"status":status},r["token"])
                return oid
            except RuntimeError as e:
                if not str(e).startswith("409"):
                    raise
        return None
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
        while len(completed)<len(ids) and time.monotonic()-start<args.timeout:
            cycle = time.monotonic()
            completed.update(x for x in pool.map(visit,enumerate(actors["riders"])) if x)
            print("Delivered",len(completed),"/",len(ids),flush=True)
            time.sleep(max(0,5-(time.monotonic()-cycle)))
    if len(completed)!=len(ids):
        raise SystemExit("Simulation timed out with "+str(len(ids)-len(completed))+" orders remaining")

if __name__=="__main__":
    main()
