import hashlib
import json
import math
import re
import sqlite3
import threading
import time
import uuid

from .db import locate
from .security import DUMMY_PASSWORD_HASH, hash_password, token, verify_password

EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,24}$")
PUBLIC_ROLES = ("customer", "restaurant", "rider")
DEFAULT_LOCATION = {"lat": 12.9716, "lng": 77.5946}

def normalize_email(value):
    if not isinstance(value, str):
        return ""
    return value.strip().lower()

def user_public(row):
    return {"id": row["id"], "email": row["email"], "role": row["role"], "actor_id": row["actor_id"]}

class Error(Exception):
    def __init__(self, status, code, message, headers=None):
        self.status, self.code, self.message, self.headers = status, code, message, headers or {}
        super().__init__(message)

def fail(status, code, message, headers=None):
    raise Error(status, code, message, headers)

def uid():
    return uuid.uuid4().hex

def coords(v):
    if not isinstance(v, dict):
        fail(400, "invalid_input", "Coordinates must contain lat and lng")
    try:
        lat, lng = float(v["lat"]), float(v["lng"])
        if not math.isfinite(lat+lng) or not -90 <= lat <= 90 or not -180 <= lng <= 180:
            raise ValueError()
        return lat, lng
    except (KeyError, ValueError, TypeError):
        fail(400, "invalid_input", "Invalid coordinates")

def integer(v, low, high, name):
    if type(v) is not int or not low <= v <= high:
        fail(400, "invalid_input", "Invalid " + name)
    return v

def distance(a, b, x, y):
    p, q = math.radians(a), math.radians(x)
    h = math.sin((q-p)/2)**2 + math.cos(p)*math.cos(q)*math.sin(math.radians(y-b)/2)**2
    return 6371000 * 2 * math.asin(min(1, math.sqrt(h)))

def event(c, oid, kind, data):
    c.execute("INSERT INTO events(order_id,kind,data,created) VALUES(?,?,?,?)",
              (oid,kind,json.dumps(data,separators=(",",":")),time.time()))

def job(c, oid, due):
    c.execute("INSERT INTO jobs(kind,ref,due) VALUES('dispatch',?,?) ON CONFLICT(kind,ref) DO UPDATE SET due=min(due,excluded.due)", (oid,due))

def order(c, oid):
    r = c.execute("SELECT * FROM orders WHERE id=?", (oid,)).fetchone()
    if not r:
        fail(404, "not_found", "Order not found")
    return r

def public(r):
    return {k:r[k] for k in ("id","customer_id","restaurant_id","status","total","rider_id")} | {"paid":bool(r["paid"])}

def authorize_order(p, r):
    if p["role"] == "admin" or (p["role"] == "customer" and p["sub"] == r["customer_id"]) or (p["role"] == "restaurant" and p["sub"] == r["restaurant_id"]) or (p["role"] == "rider" and p["sub"] == r["rider_id"]):
        return
    fail(403, "forbidden", "Order access denied")

class Service:
    def __init__(self, db, secret, radius=5000):
        self.db, self.secret, self.radius = db, secret, radius
        self.stop = threading.Event()

    def actors(self, body):
        counts = {role:integer(body.get(role+"s",0),0,1000,role+" count") for role in ("rider","restaurant","customer")}
        cap = integer(body.get("rider_capacity",1),1,10,"capacity")
        lat,lng = coords(body.get("near"))
        result = {}
        now = time.time()
        with self.db.write() as c:
            for role,n in counts.items():
                result[role+"s"] = []
                for i in range(n):
                    ident = uid()
                    # Spread test actors deterministically around the requested point.
                    a = max(-90,min(90,lat + (i%11-5)*0.0001))
                    b = ((lng + (i//11%11-5)*0.0001 + 180)%360)-180
                    c.execute("INSERT INTO actors(id,role,capacity,lat,lng,last_seen) VALUES(?,?,?,?,?,?)",
                              (ident,role,cap if role=="rider" else 1,a,b,now))
                    if role=="rider":
                        locate(c,ident,a,b,now)
                    item = {"id":ident,"token":token(self.secret,ident,role)}
                    if role=="rider":
                        item["capacity"] = cap
                    result[role+"s"].append(item)
        return result

    def create(self, p, body, key):
        if p["role"] != "customer":
            fail(403,"forbidden","Customer role required")
        if not isinstance(key,str) or not 1 <= len(key) <= 200 or not key.strip():
            fail(400,"invalid_input","Idempotency-Key is required")
        digest = hashlib.sha256(json.dumps(body,sort_keys=True,separators=(",",":")).encode()).hexdigest()
        with self.db.write() as c:
            old = c.execute("SELECT * FROM idem WHERE customer_id=? AND key=?",(p["sub"],key)).fetchone()
            if old:
                if old["hash"] != digest:
                    fail(409,"idempotency_conflict","Key already used with a different body")
                return public(order(c,old["order_id"]))
            rid = body.get("restaurant_id")
            if not isinstance(rid,str):
                fail(400,"invalid_input","restaurant_id is required")
            restaurant = c.execute("SELECT * FROM actors WHERE id=? AND role='restaurant'",(rid,)).fetchone()
            if not restaurant:
                fail(404,"not_found","Restaurant not found")
            customer = c.execute("SELECT * FROM actors WHERE id=? AND role='customer'",(p["sub"],)).fetchone()
            if not customer:
                fail(403,"forbidden","Unknown customer")
            total = integer(body.get("total"),1,100000000,"total in cents")
            dest = body.get("delivery_location",body.get("delivery_address",{"lat":customer["lat"],"lng":customer["lng"]}))
            a,b = coords(dest)
            oid, now = uid(), time.time()
            c.execute("INSERT INTO orders(id,customer_id,restaurant_id,status,total,lat,lng,destlat,destlng,created,updated) VALUES(?,?,?,'PLACED',?,?,?,?,?,?,?)",
                      (oid,p["sub"],rid,total,restaurant["lat"],restaurant["lng"],a,b,now,now))
            c.execute("INSERT INTO idem VALUES(?,?,?,?)",(p["sub"],key,digest,oid))
            event(c,oid,"status",{"order_id":oid,"status":"PLACED"})
            return public(order(c,oid))

    def status(self, p, oid, target):
        if not isinstance(target,str):
            fail(400,"invalid_input","status is required")
        target = target.upper()
        with self.db.write() as c:
            r = order(c,oid)
            authorize_order(p,r)
            src = r["status"]
            allowed = {"PLACED":"ACCEPTED","ACCEPTED":"READY","READY":"PICKED_UP","PICKED_UP":"DELIVERED"}
            if target == "CANCELLED":
                if src not in ("PLACED","ACCEPTED","READY") or (p["role"]=="customer" and src!="PLACED") or p["role"]=="rider":
                    fail(409,"illegal_transition","Cancellation not allowed")
            else:
                if allowed.get(src) != target:
                    fail(409,"illegal_transition","Invalid status transition")
                if target in ("ACCEPTED","READY") and p["role"] not in ("restaurant","admin"):
                    fail(403,"forbidden","Restaurant role required")
                if target in ("PICKED_UP","DELIVERED") and p["role"] not in ("rider","admin"):
                    fail(403,"forbidden","Assigned rider role required")
                if target == "ACCEPTED" and not r["paid"]:
                    fail(409,"payment_required","Payment must succeed first")
                if target == "PICKED_UP" and not r["rider_id"]:
                    fail(409,"unassigned","Rider must accept an offer first")
            c.execute("UPDATE orders SET status=?,updated=? WHERE id=?",(target,time.time(),oid))
            if target == "READY":
                job(c,oid,time.time())
            if target == "CANCELLED":
                c.execute("UPDATE offers SET state='cancelled' WHERE order_id=? AND state='pending'",(oid,))
                c.execute("DELETE FROM jobs WHERE ref=? AND kind='dispatch'",(oid,))
            event(c,oid,"status",{"order_id":oid,"status":target})
            return public(order(c,oid))

    def location(self, p, rid, body):
        if p["role"] != "rider" or p["sub"] != rid:
            fail(403,"forbidden","Rider can update only their location")
        a,b = coords(body)
        with self.db.write() as c:
            if not c.execute("SELECT 1 FROM actors WHERE id=? AND role='rider'",(rid,)).fetchone():
                fail(404,"not_found","Rider not found")
            locate(c,rid,a,b,time.time())
            for r in c.execute("SELECT id FROM orders WHERE rider_id=? AND status IN ('READY','PICKED_UP')",(rid,)).fetchall():
                event(c,r["id"],"location",self.tracking(c,r["id"]))
        return {"ok":True}

    def tracking(self, c, oid):
        r = order(c,oid)
        data = {"order_id":oid,"status":r["status"],"rider_id":r["rider_id"],"location":None,"eta_seconds":None}
        if r["rider_id"]:
            rider = c.execute("SELECT * FROM actors WHERE id=?",(r["rider_id"],)).fetchone()
            if rider and rider["lat"] is not None:
                data["location"] = {"lat":rider["lat"],"lng":rider["lng"],"timestamp":rider["last_seen"]}
                if r["status"] in ("READY","PICKED_UP"):
                    dest = (r["lat"],r["lng"]) if r["status"]=="READY" else (r["destlat"],r["destlng"])
                    meters = distance(rider["lat"],rider["lng"],*dest)
                    if r["status"]=="READY":
                        meters += distance(r["lat"],r["lng"],r["destlat"],r["destlng"])
                    data["eta_seconds"] = math.ceil(meters/5.5 + (90 if r["status"]=="READY" else 0))
        return data

    def dispatch(self, c, oid, now):
        r = order(c,oid)
        if r["status"] != "READY" or r["rider_id"]:
            return
        c.execute("UPDATE offers SET state='expired' WHERE order_id=? AND state='pending' AND expires<=?",(oid,now))
        live = c.execute("SELECT expires FROM offers WHERE order_id=? AND state='pending'",(oid,)).fetchone()
        if live:
            job(c,oid,live["expires"])
            return
        dlat = self.radius/111000
        dlng = min(180,self.radius/(111000*max(0.00001,math.cos(math.radians(r["lat"])))))
        lo, hi = r["lng"]-dlng, r["lng"]+dlng
        if lo < -180 or hi > 180:
            lo,hi = -180,180
        rows = c.execute("""
          SELECT a.* FROM rider_geo g JOIN actors a ON a.rowid=g.rid
          WHERE g.maxlat>=? AND g.minlat<=? AND g.maxlng>=? AND g.minlng<=?
          AND a.last_seen>? AND a.role='rider'
          AND NOT EXISTS(SELECT 1 FROM offers o WHERE o.order_id=? AND o.rider_id=a.id AND o.created>?)
          AND (SELECT count(*) FROM orders x WHERE x.rider_id=a.id AND x.status IN ('READY','PICKED_UP'))
            + (SELECT count(*) FROM offers f WHERE f.rider_id=a.id AND f.state='pending' AND f.expires>?) < a.capacity
        """,(r["lat"]-dlat,r["lat"]+dlat,lo,hi,now-60,oid,now-120,now)).fetchall()
        candidates = sorted((distance(r["lat"],r["lng"],a["lat"],a["lng"]),a["id"]) for a in rows)
        candidate = next((rid for dist,rid in candidates if dist<=self.radius),None)
        if not candidate:
            job(c,oid,now+2)
            return
        expires = now+30
        c.execute("INSERT INTO offers VALUES(?,?,?,'pending',?,?)",(uid(),oid,candidate,expires,now))
        job(c,oid,expires)

    def tick(self):
        with self.db.read() as c:
            if not c.execute("SELECT 1 FROM jobs WHERE due<=? LIMIT 1",(time.time(),)).fetchone():
                return False
        with self.db.write() as c:
            now = time.time()
            j = c.execute("SELECT * FROM jobs WHERE due<=? ORDER BY due,id LIMIT 1",(now,)).fetchone()
            if not j:
                return False
            c.execute("DELETE FROM jobs WHERE id=?",(j["id"],))
            self.dispatch(c,j["ref"],now)
            return True

    def worker(self):
        import logging
        while not self.stop.is_set():
            try:
                if not self.tick():
                    self.stop.wait(0.1)
            except Exception:
                logging.exception("Dispatch job failed")
                self.stop.wait(1)

    def offers(self, p, rid):
        if p["role"] != "rider" or p["sub"] != rid:
            fail(403,"forbidden","Rider access required")
        with self.db.read() as c:
            rows = c.execute("SELECT id,order_id FROM offers WHERE rider_id=? AND state='pending' AND expires>?",(rid,time.time()))
            return {"offers":[{"offer_id":r["id"],"order_id":r["order_id"]} for r in rows]}

    def accept(self, p, rid, fid):
        if p["role"] != "rider" or p["sub"] != rid:
            fail(403,"forbidden","Rider access required")
        with self.db.write() as c:
            now = time.time()
            f = c.execute("SELECT * FROM offers WHERE id=? AND rider_id=?",(fid,rid)).fetchone()
            if not f:
                fail(404,"not_found","Offer not found")
            oid = f["order_id"]
            r = order(c,oid)
            if f["state"] == "accepted" and r["rider_id"] == rid:
                return public(r)
            if f["state"] != "pending" or f["expires"] <= now or r["status"] != "READY" or r["rider_id"]:
                fail(409,"offer_expired","Offer is no longer available")
            a = c.execute("SELECT * FROM actors WHERE id=? AND role='rider'",(rid,)).fetchone()
            occupied = c.execute("SELECT count(*) FROM orders WHERE rider_id=? AND status IN ('READY','PICKED_UP')",(rid,)).fetchone()[0]
            if not a or a["last_seen"] <= now-60 or occupied >= a["capacity"]:
                fail(409,"rider_unavailable","Rider is unavailable")
            c.execute("UPDATE offers SET state='accepted' WHERE id=?",(fid,))
            c.execute("UPDATE orders SET rider_id=?,updated=? WHERE id=? AND rider_id IS NULL",(rid,now,oid))
            c.execute("DELETE FROM jobs WHERE kind='dispatch' AND ref=?",(oid,))
            event(c,oid,"assignment",self.tracking(c,oid))
            return public(order(c,oid))

    def payment(self, body):
        if body.get("type") != "payment.succeeded" or not isinstance(body.get("data"),dict):
            fail(400,"invalid_input","Unsupported payment event")
        eid, data = body.get("id"), body["data"]
        if not isinstance(eid,str) or not 1 <= len(eid) <= 200 or not isinstance(data.get("order_id"),str):
            fail(400,"invalid_input","Invalid payment event")
        amount = integer(data.get("amount"),1,100000000,"amount in cents")
        with self.db.write() as c:
            old = c.execute("SELECT * FROM payments WHERE event_id=?",(eid,)).fetchone()
            if old:
                if old["order_id"] != data["order_id"] or old["amount"] != amount:
                    fail(409,"payment_conflict","Event ID already used")
                return {"ok":True,"duplicate":True}
            r = order(c,data["order_id"])
            if r["total"] != amount or r["status"] == "CANCELLED" or r["paid"]:
                fail(409,"payment_conflict","Payment does not match an unpaid order")
            c.execute("INSERT INTO payments VALUES(?,?,?)",(eid,r["id"],amount))
            c.execute("UPDATE orders SET paid=1,updated=? WHERE id=?",(time.time(),r["id"]))
            event(c,r["id"],"payment",{"paid":True})
            return {"ok":True,"duplicate":False}

    def support_facts(self, p, oid):
        with self.db.read() as c:
            c.execute("BEGIN")
            r = order(c,oid)
            authorize_order(p,r)
            tracking = self.tracking(c,oid)
            stage = c.execute("SELECT created FROM events WHERE order_id=? AND kind='status' ORDER BY seq DESC LIMIT 1",(oid,)).fetchone()
            return {"status":r["status"],"eta_seconds":tracking["eta_seconds"]} | self.classify_delay(
                r, stage["created"] if stage else r["created"])

    def classify_delay(self, r, stage_started):
        now = time.time()
        age = max(0,int(now-r["created"]))
        stage_age = max(0,int(now-stage_started))
        if r["status"] == "PLACED":
            reason = "awaiting_payment" if not r["paid"] else "awaiting_restaurant"
        elif r["status"] == "ACCEPTED":
            reason = "food_preparation"
        elif r["status"] == "READY" and not r["rider_id"]:
            reason = "awaiting_rider"
        elif r["status"] == "READY":
            reason = "rider_en_route_to_restaurant"
        elif r["status"] == "CANCELLED":
            reason = "cancelled"
        elif r["status"] == "DELIVERED":
            reason = "completed"
        else:
            reason = "in_transit"
        late = r["status"] not in ("DELIVERED","CANCELLED") and age > 600
        return {"delay_reason":reason,"late":late,"order_age_seconds":age,"stage_age_seconds":stage_age}

    def support(self, p, body):
        if p["role"] not in ("customer","admin"):
            fail(403,"forbidden","Customer or admin role required")
        oid, question = body.get("order_id"), body.get("question",body.get("message"))
        if not isinstance(oid,str) or not oid or not isinstance(question,str) or not 1 <= len(question) <= 1000:
            fail(400,"invalid_input","order_id and question are required")
        from .support_ai import ask
        return ask(question,lambda: self.support_facts(p,oid))

    def register_user(self, body):
        email = normalize_email(body.get("email"))
        if not email or len(email) > 254 or not EMAIL_RE.fullmatch(email):
            fail(400, "invalid_input", "A valid email address is required")
        password = body.get("password")
        if not isinstance(password, str) or len(password) < 8 or len(password) > 128:
            fail(400, "invalid_input", "Password must be 8 to 128 characters")
        role = body.get("role", "customer")
        if role == "admin":
            fail(403, "forbidden", "Self-registration as admin is not allowed")
        if role not in PUBLIC_ROLES:
            fail(400, "invalid_input", "Role must be customer, restaurant, or rider")
        lat, lng = coords(body.get("location", DEFAULT_LOCATION))
        cap = integer(body.get("capacity", 2 if role == "rider" else 1), 1, 10, "capacity")
        password_hash = hash_password(password)
        user_id, actor_id, now = uid(), uid(), time.time()
        try:
            with self.db.write() as c:
                if c.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
                    fail(409, "email_exists", "An account with this email already exists")
                c.execute(
                    "INSERT INTO actors(id,role,capacity,lat,lng,last_seen) VALUES(?,?,?,?,?,?)",
                    (actor_id, role, cap if role == "rider" else 1, lat, lng, now if role == "rider" else None),
                )
                if role == "rider":
                    locate(c, actor_id, lat, lng, now)
                c.execute(
                    "INSERT INTO users(id,email,password_hash,role,actor_id,created) VALUES(?,?,?,?,?,?)",
                    (user_id, email, password_hash, role, actor_id, now),
                )
        except sqlite3.IntegrityError:
            fail(409, "email_exists", "An account with this email already exists")
        user = {"id": user_id, "email": email, "role": role, "actor_id": actor_id}
        return {"token": token(self.secret, actor_id, role), "user": user}

    def login(self, body):
        email = normalize_email(body.get("email"))
        password = body.get("password")
        valid_pw = isinstance(password, str) and 1 <= len(password) <= 256
        row = None
        if email and len(email) <= 254:
            with self.db.read() as c:
                row = c.execute(
                    "SELECT id,email,password_hash,role,actor_id FROM users WHERE email=?",
                    (email,),
                ).fetchone()
        stored = row["password_hash"] if row else DUMMY_PASSWORD_HASH
        ok = verify_password(password if valid_pw else "", stored)
        if not row or not valid_pw or not ok or row["role"] not in PUBLIC_ROLES:
            fail(401, "invalid_credentials", "Invalid email or password")
        return {"token": token(self.secret, row["actor_id"], row["role"]), "user": user_public(row)}

    def me(self, p):
        with self.db.read() as c:
            row = c.execute(
                "SELECT id,email,role,actor_id FROM users WHERE actor_id=? AND role=?",
                (p["sub"], p["role"]),
            ).fetchone()
        if not row:
            fail(401, "unauthorized", "Valid user session required")
        return {"user": user_public(row)}

    def register(self, p, body):
        if p["role"] != "admin":
            fail(403,"forbidden","Admin role required")
        role = body.get("role")
        if role not in ("customer","restaurant","rider"):
            fail(400,"invalid_input","Invalid actor role")
        a,b = coords(body.get("location"))
        cap = integer(body.get("capacity",1),1,10,"capacity")
        ident, now = uid(), time.time()
        with self.db.write() as c:
            c.execute("INSERT INTO actors(id,role,capacity,lat,lng,last_seen) VALUES(?,?,?,?,?,?)",
                      (ident,role,cap,a,b,now if role=="rider" else None))
            if role == "rider":
                locate(c,ident,a,b,now)
        return {"id":ident,"role":role,"capacity":cap,"token":token(self.secret,ident,role)}
