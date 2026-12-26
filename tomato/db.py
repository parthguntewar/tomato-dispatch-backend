import contextlib
import os
import sqlite3
import time

SCHEMA = """
CREATE TABLE IF NOT EXISTS actors (
 id TEXT PRIMARY KEY, role TEXT NOT NULL, capacity INTEGER NOT NULL DEFAULT 1,
 lat REAL, lng REAL, last_seen REAL
);
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('customer','restaurant','rider')),
 actor_id TEXT NOT NULL, created REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS users_actor ON users(actor_id);
CREATE VIRTUAL TABLE IF NOT EXISTS rider_geo USING rtree(rid,minlat,maxlat,minlng,maxlng);
CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, restaurant_id TEXT NOT NULL,
 status TEXT NOT NULL, total INTEGER NOT NULL, paid INTEGER NOT NULL DEFAULT 0,
 lat REAL NOT NULL, lng REAL NOT NULL, destlat REAL NOT NULL, destlng REAL NOT NULL,
 rider_id TEXT, created REAL NOT NULL, updated REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS idem (
 customer_id TEXT NOT NULL, key TEXT NOT NULL, hash TEXT NOT NULL, order_id TEXT NOT NULL,
 PRIMARY KEY(customer_id,key)
);
CREATE TABLE IF NOT EXISTS offers (
 id TEXT PRIMARY KEY, order_id TEXT NOT NULL, rider_id TEXT NOT NULL,
 state TEXT NOT NULL, expires REAL NOT NULL, created REAL NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_live_offer ON offers(order_id) WHERE state='pending';
CREATE INDEX IF NOT EXISTS rider_offers ON offers(rider_id,state,expires);
CREATE INDEX IF NOT EXISTS order_riders ON orders(rider_id,status);
CREATE TABLE IF NOT EXISTS jobs (
 id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, ref TEXT NOT NULL,
 due REAL NOT NULL, UNIQUE(kind,ref)
);
CREATE INDEX IF NOT EXISTS due_jobs ON jobs(due);
CREATE TABLE IF NOT EXISTS events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL, kind TEXT NOT NULL,
 data TEXT NOT NULL, created REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS order_events ON events(order_id,seq);
CREATE TABLE IF NOT EXISTS payments (
 event_id TEXT PRIMARY KEY, order_id TEXT NOT NULL, amount INTEGER NOT NULL
);
"""

class Database:
    def __init__(self, path):
        self.path = path
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with contextlib.closing(self.connect()) as c:
            c.execute("PRAGMA journal_mode=WAL")
            c.executescript(SCHEMA)

    def connect(self):
        c = sqlite3.connect(self.path, timeout=15, isolation_level=None)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA busy_timeout=15000")
        c.execute("PRAGMA foreign_keys=ON")
        return c

    @contextlib.contextmanager
    def read(self):
        c = self.connect()
        try:
            yield c
        finally:
            c.close()

    @contextlib.contextmanager
    def write(self):
        c = self.connect()
        try:
            c.execute("BEGIN IMMEDIATE")
            yield c
            c.commit()
        except BaseException:
            c.rollback()
            raise
        finally:
            c.close()

def locate(c, rider, lat, lng, now):
    row = c.execute("SELECT rowid FROM actors WHERE id=? AND role='rider'", (rider,)).fetchone()
    if not row:
        return
    c.execute("UPDATE actors SET lat=?,lng=?,last_seen=? WHERE id=?", (lat,lng,now,rider))
    c.execute("INSERT OR REPLACE INTO rider_geo VALUES (?,?,?,?,?)", (row[0],lat,lat,lng,lng))
