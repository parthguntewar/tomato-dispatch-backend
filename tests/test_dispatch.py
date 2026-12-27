import concurrent.futures
import hashlib
import hmac
import http.client
import io
import json
import os
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch

from tomato.server import make_server
from tomato.service import Error

class DispatchTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.server = make_server(port=0,db_path=self.tmp.name+"/test.db",eval_enabled=True)
        self.thread = threading.Thread(target=self.server.serve_forever,daemon=True)
        self.thread.start()
        self.base = "http://127.0.0.1:"+str(self.server.server_port)
        self.s = self.server.service

    def tearDown(self):
        self.s.stop.set()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.tmp.cleanup()

    def req(self,path,body=None,token=None,headers=None):
        h = {"Content-Type":"application/json"} | (headers or {})
        if token:
            h["Authorization"] = "Bearer "+token
        request = urllib.request.Request(self.base+path,data=json.dumps(body).encode() if body is not None else None,headers=h)
        try:
            with urllib.request.urlopen(request,timeout=10) as r:
                return r.status,json.load(r)
        except urllib.error.HTTPError as e:
            return e.code,json.load(e)

    def actors(self,riders=1,capacity=1):
        return self.req("/api/eval/actors",{"riders":riders,"restaurants":1,"customers":1,
                    "near":{"lat":51.5,"lng":-0.12},"rider_capacity":capacity})[1]

    def ready(self,a,key):
        customer,rest = a["customers"][0],a["restaurants"][0]
        body = {"restaurant_id":rest["id"],"total":1200}
        code,o = self.req("/api/orders",body,customer["token"],{"Idempotency-Key":key})
        self.assertEqual(code,201)
        raw = json.dumps({"id":"pay-"+key,"type":"payment.succeeded","data":{"order_id":o["id"],"amount":1200}}).encode()
        t = str(int(time.time()))
        sig = hmac.new(b"whsec_aiopen_r2_test",t.encode()+b"."+raw,hashlib.sha256).hexdigest()
        req = urllib.request.Request(self.base+"/api/payments/webhook",data=raw,headers={"X-Signature":"t="+t+",v1="+sig})
        with urllib.request.urlopen(req) as response:
            self.assertEqual(response.status,200)
        for status in ("ACCEPTED","READY"):
            code,_ = self.req("/api/orders/"+o["id"]+"/status",{"status":status},rest["token"])
            self.assertEqual(code,200)
        return o["id"]

    def test_idempotency_payment_and_roles(self):
        a = self.actors()
        body = {"restaurant_id":a["restaurants"][0]["id"],"total":1200}
        tok = a["customers"][0]["token"]
        _,o = self.req("/api/orders",body,tok,{"Idempotency-Key":"a"})
        _,again = self.req("/api/orders",body,tok,{"Idempotency-Key":"a"})
        self.assertEqual(o["id"],again["id"])
        self.assertEqual(self.req("/api/orders",body|{"total":1300},tok,{"Idempotency-Key":"a"})[0],409)
        self.assertEqual(self.req("/api/orders/"+o["id"]+"/status",{"status":"ACCEPTED"},a["restaurants"][0]["token"])[0],409)
        self.assertEqual(self.req("/api/payments/webhook",{"id":"fake"})[0],401)
        self.assertEqual(self.req("/api/orders/"+o["id"])[0],401)

    def test_parallel_capacity_and_accept(self):
        a = self.actors(riders=3,capacity=2)
        ids = [self.ready(a,str(i)) for i in range(12)]
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
            list(ex.map(lambda _: self.s.tick(),range(20)))
        offers = []
        for rider in a["riders"]:
            _,data = self.req("/api/riders/"+rider["id"]+"/offers",token=rider["token"])
            self.assertLessEqual(len(data["offers"]),2)
            offers.extend((rider,f) for f in data["offers"])
        self.assertEqual(len(offers),6)
        def accept(pair):
            rider,f = pair
            return self.req("/api/riders/"+rider["id"]+"/offers/"+f["offer_id"]+"/accept",{},rider["token"])[0]
        with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
            results = list(ex.map(accept,offers*2))
        self.assertTrue(all(x==200 for x in results))
        with self.s.db.read() as c:
            self.assertEqual(c.execute("SELECT count(*) FROM orders WHERE rider_id IS NOT NULL").fetchone()[0],6)
            self.assertEqual(c.execute("SELECT max(n) FROM (SELECT count(*) n FROM orders WHERE rider_id IS NOT NULL GROUP BY rider_id)").fetchone()[0],2)

    def test_expiry_and_offline(self):
        a = self.actors(riders=2)
        oid = self.ready(a,"expiry")
        self.s.tick()
        with self.s.db.write() as c:
            f = c.execute("SELECT * FROM offers WHERE order_id=?",(oid,)).fetchone()
            c.execute("UPDATE offers SET expires=? WHERE id=?",(time.time()-1,f["id"]))
            c.execute("UPDATE jobs SET due=?",(time.time()-1,))
        rider = next(r for r in a["riders"] if r["id"]==f["rider_id"])
        self.assertEqual(self.req("/api/riders/"+rider["id"]+"/offers/"+f["id"]+"/accept",{},rider["token"])[0],409)
        self.s.tick()
        with self.s.db.read() as c:
            new = c.execute("SELECT * FROM offers WHERE order_id=? AND state='pending'",(oid,)).fetchone()
            self.assertNotEqual(new["rider_id"],f["rider_id"])
        with self.s.db.write() as c:
            c.execute("UPDATE actors SET last_seen=? WHERE role='rider'",(time.time()-61,))
        newr = next(r for r in a["riders"] if r["id"]==new["rider_id"])
        self.assertEqual(self.req("/api/riders/"+newr["id"]+"/offers/"+new["id"]+"/accept",{},newr["token"])[0],409)

    def test_tracking_and_support(self):
        a = self.actors()
        oid = self.ready(a,"track")
        self.s.tick()
        rider = a["riders"][0]
        _,offers = self.req("/api/riders/"+rider["id"]+"/offers",token=rider["token"])
        fid = offers["offers"][0]["offer_id"]
        self.req("/api/riders/"+rider["id"]+"/offers/"+fid+"/accept",{},rider["token"])
        self.req("/api/riders/"+rider["id"]+"/location",{"lat":51.501,"lng":-0.12},rider["token"])
        _,ans = self.req("/api/support/ask",{"order_id":oid,"question":"Where is my order?"},a["customers"][0]["token"])
        self.assertEqual(ans["facts"]["status"],"READY")
        with self.s.db.read() as c:
            snap = self.s.tracking(c,oid)
            self.assertEqual(snap["location"]["lat"],51.501)
            self.assertGreater(snap["eta_seconds"],0)
            self.assertTrue(c.execute("SELECT 1 FROM events WHERE order_id=? AND kind='location'",(oid,)).fetchone())

    def test_sse_snapshot_and_location(self):
        a = self.actors()
        oid = self.ready(a,"sse")
        self.s.tick()
        rider = a["riders"][0]
        _,offers = self.req("/api/riders/"+rider["id"]+"/offers",token=rider["token"])
        self.req("/api/riders/"+rider["id"]+"/offers/"+offers["offers"][0]["offer_id"]+"/accept",{},rider["token"])
        req = urllib.request.Request(self.base+"/api/orders/"+oid+"/track",
                                     headers={"Authorization":"Bearer "+a["customers"][0]["token"]})
        with urllib.request.urlopen(req,timeout=5) as stream:
            self.assertEqual(stream.readline().decode().strip(),"event: snapshot")
            self.assertIn(b'"status":"READY"',stream.readline())
            self.assertEqual(stream.readline().strip(),b"")
            self.req("/api/riders/"+rider["id"]+"/location",{"lat":51.502,"lng":-0.12},rider["token"])
            self.assertTrue(stream.readline().startswith(b"id:"))
            self.assertEqual(stream.readline().strip(),b"event: location")
            self.assertIn(b"51.502",stream.readline())

    def test_support_tool_loop_and_ownership(self):
        a = self.actors()
        oid = self.ready(a,"ai")
        other = self.actors()["customers"][0]
        body = {"order_id":oid,"question":"Why is my order late?"}
        with patch.dict(os.environ,{"OPENAI_API_KEY":"test"}), patch("urllib.request.urlopen") as network:
            from tomato.security import verify
            principal = verify(self.server.jwt_secret,other["token"])
            with self.assertRaises(Error) as err:
                self.s.support(principal,body)
            self.assertEqual(err.exception.status,403)
            network.assert_not_called()
        from tomato.security import verify
        principal = verify(self.server.jwt_secret,a["customers"][0]["token"])
        with self.s.db.write() as c:
            c.execute("UPDATE orders SET created=?,updated=? WHERE id=?",(time.time()-900,time.time(),oid))
        from tomato.support_ai import answers
        facts = self.s.support_facts(principal,oid)
        self.assertTrue(facts["late"])
        self.assertGreaterEqual(facts["order_age_seconds"],900)
        requests = []
        def model(req,**kwargs):
            payload = json.loads(req.data)
            requests.append(payload)
            if len(requests)==1:
                msg = {"role":"assistant","content":None,"tool_calls":[
                    {"id":"call1","type":"function","function":{"name":"classify_delay","arguments":"{}"}}]}
            else:
                result = json.loads(payload["messages"][-1]["content"])
                self.assertTrue(result["late"])
                msg = {"role":"assistant","content":json.dumps({"answer":result["allowed_answers"]["delay"]})}
            return io.BytesIO(json.dumps({"choices":[{"message":msg}]}).encode())
        with patch.dict(os.environ,{"OPENAI_API_KEY":"test"}), patch("urllib.request.urlopen",side_effect=model):
            response = self.s.support(principal,body)
        self.assertEqual(response["provider"],"model")
        self.assertEqual(response["tool_calls"],["classify_delay"])
        self.assertEqual(response["answer"],answers(facts)["delay"])
        self.assertEqual(len(requests),2)

    def test_support_rejects_unfounded_model_answer(self):
        a = self.actors()
        oid = self.ready(a,"ground")
        from tomato.security import verify
        principal = verify(self.server.jwt_secret,a["customers"][0]["token"])
        messages = [
            {"role":"assistant","content":None,"tool_calls":[
                {"id":"c","type":"function","function":{"name":"get_order_status","arguments":"{}"}}]},
            {"role":"assistant","content":'{"answer":"Your order is delivered."}'}]
        def model(*args,**kwargs):
            return io.BytesIO(json.dumps({"choices":[{"message":messages.pop(0)}]}).encode())
        with patch.dict(os.environ,{"OPENAI_API_KEY":"test"}), patch("urllib.request.urlopen",side_effect=model):
            response = self.s.support(principal,{"order_id":oid,"question":"Where is my order?"})
        self.assertEqual(response["provider"],"local")
        self.assertIn("ready",response["answer"])

    def test_webhook_whitespace_and_forged_malformed_body(self):
        a = self.actors()
        body = {"restaurant_id":a["restaurants"][0]["id"],"total":1200}
        _,o = self.req("/api/orders",body,a["customers"][0]["token"],{"Idempotency-Key":"wh-ws"})
        raw = json.dumps({"id":"pay-wh-ws","type":"payment.succeeded","data":{"order_id":o["id"],"amount":1200}},separators=(",",":")).encode()
        t = str(int(time.time()))
        sig = hmac.new(b"whsec_aiopen_r2_test",t.encode()+b"."+raw,hashlib.sha256).hexdigest()
        req = urllib.request.Request(
            self.base+"/api/payments/webhook",
            data=raw,
            headers={"Content-Type":"application/json","X-Signature":f" t = {t} , v1 = {sig} "},
        )
        with urllib.request.urlopen(req,timeout=10) as res:
            self.assertEqual(res.status,200)
            self.assertEqual(json.load(res),{"ok":True,"duplicate":False})
        bad_req = urllib.request.Request(
            self.base+"/api/payments/webhook",
            data=b"{not valid json",
            headers={"Content-Type":"application/json","X-Signature":f"t={t},v1=deadbeef"},
        )
        with self.assertRaises(urllib.error.HTTPError) as err:
            urllib.request.urlopen(bad_req,timeout=10)
        self.assertEqual(err.exception.code,401)
        payload = json.load(err.exception)
        self.assertEqual(payload["error"]["code"],"invalid_signature")

    def test_head_health_and_json_method_errors(self):
        conn = http.client.HTTPConnection("127.0.0.1",self.server.server_port,timeout=10)
        try:
            conn.request("HEAD","/health")
            res = conn.getresponse()
            body = res.read()
            self.assertEqual(res.status,200)
            self.assertEqual(body,b"")
            conn.request("DELETE","/api/orders/abc")
            res = conn.getresponse()
            payload = json.loads(res.read())
            self.assertEqual(res.status,405)
            self.assertEqual(payload["error"]["code"],"method_not_allowed")
            conn.request("CUSTOMVERB","/health")
            res = conn.getresponse()
            payload = json.loads(res.read())
            self.assertEqual(res.status,501)
            self.assertEqual(payload["error"]["code"],"not_implemented")
        finally:
            conn.close()

    def test_classify_delay_ready_with_rider_and_eta_clamp(self):
        from tomato.security import verify
        from tomato.support_ai import answers
        a = self.actors()
        oid = self.ready(a,"ready-assigned")
        self.s.tick()
        rider = a["riders"][0]
        _,offers = self.req("/api/riders/"+rider["id"]+"/offers",token=rider["token"])
        self.req("/api/riders/"+rider["id"]+"/offers/"+offers["offers"][0]["offer_id"]+"/accept",{},rider["token"])
        principal = verify(self.server.jwt_secret,a["customers"][0]["token"])
        facts = self.s.support_facts(principal,oid)
        self.assertEqual(facts["delay_reason"],"rider_en_route_to_restaurant")
        text = answers({"status":"READY","eta_seconds":0,"delay_reason":"rider_en_route_to_restaurant","late":False})
        self.assertIn("1 minute.",text["status"])
        self.assertIn("rider en route to restaurant",text["delay"])

    def test_idempotency_whitespace_and_rate_limit_headers(self):
        a = self.actors()
        body = {"restaurant_id":a["restaurants"][0]["id"],"total":1200}
        code,err = self.req("/api/orders",body,a["customers"][0]["token"],{"Idempotency-Key":"   \t "})
        self.assertEqual(code,400)
        self.assertEqual(err["error"]["code"],"invalid_input")
        # Exhaust /api/eval/actors bucket for a forwarded client IP and confirm Retry-After + /health exemption.
        for _ in range(10):
            code,_ = self.req("/api/eval/actors",{"riders":0,"restaurants":0,"customers":0,"near":{"lat":51.5,"lng":-0.12}},
                              headers={"X-Forwarded-For":"203.0.113.10, 10.0.0.1"})
            self.assertEqual(code,200)
        req = urllib.request.Request(
            self.base+"/api/eval/actors",
            data=json.dumps({"riders":0,"restaurants":0,"customers":0,"near":{"lat":51.5,"lng":-0.12}}).encode(),
            headers={"Content-Type":"application/json","X-Forwarded-For":"203.0.113.10, 10.0.0.1"},
        )
        with self.assertRaises(urllib.error.HTTPError) as http_err:
            urllib.request.urlopen(req,timeout=10)
        self.assertEqual(http_err.exception.code,429)
        self.assertGreaterEqual(int(http_err.exception.headers["Retry-After"]),1)
        # Different forwarded IP is unaffected.
        code,_ = self.req("/api/eval/actors",{"riders":0,"restaurants":0,"customers":0,"near":{"lat":51.5,"lng":-0.12}},
                          headers={"X-Forwarded-For":"203.0.113.20, 10.0.0.1"})
        self.assertEqual(code,200)
        # /health is exempt from rate limiting even for the throttled IP.
        code,_ = self.req("/health",headers={"X-Forwarded-For":"203.0.113.10, 10.0.0.1"})
        self.assertEqual(code,200)

    def test_unread_body_on_early_error_sets_connection_close(self):
        # Exhaust eval bucket then confirm 429 on POST with unread body sends Connection: close.
        payload = json.dumps({"riders":0,"restaurants":0,"customers":0,"near":{"lat":12.9716,"lng":77.5946}}).encode()
        conn = http.client.HTTPConnection("127.0.0.1",self.server.server_port,timeout=10)
        try:
            for _ in range(10):
                conn.request("POST","/api/eval/actors",body=payload,headers={"Content-Type":"application/json","X-Forwarded-For":"198.51.100.200"})
                r = conn.getresponse()
                r.read()
                self.assertEqual(r.status,200)
            conn.request("POST","/api/eval/actors",body=payload,headers={"Content-Type":"application/json","X-Forwarded-For":"198.51.100.200"})
            r = conn.getresponse()
            r.read()
            self.assertEqual(r.status,429)
            self.assertEqual((r.getheader("Connection") or "").lower(),"close")
            self.assertGreaterEqual(int(r.getheader("Retry-After")),1)
        finally:
            conn.close()

    def test_sse_replay_preserves_recorded_status_and_closes_on_terminal(self):
        a = self.actors()
        oid = self.ready(a,"sse-replay")
        self.s.tick()
        rider = a["riders"][0]
        _,offers = self.req("/api/riders/"+rider["id"]+"/offers",token=rider["token"])
        self.req("/api/riders/"+rider["id"]+"/offers/"+offers["offers"][0]["offer_id"]+"/accept",{},rider["token"])
        for status in ("PICKED_UP","DELIVERED"):
            self.assertEqual(self.req("/api/orders/"+oid+"/status",{"status":status},rider["token"])[0],200)
        with self.s.db.read() as c:
            placed_seq = c.execute("SELECT seq FROM events WHERE order_id=? AND kind='status' ORDER BY seq LIMIT 1",(oid,)).fetchone()[0]
        req = urllib.request.Request(
            self.base+"/api/orders/"+oid+"/track",
            headers={"Authorization":"Bearer "+a["customers"][0]["token"],"Last-Event-ID":str(placed_seq)},
        )
        with urllib.request.urlopen(req,timeout=5) as stream:
            raw = stream.read().decode()
        self.assertIn("event: snapshot",raw)
        frames = [f for f in raw.split("\n\n") if f.strip()]
        status_events = []
        for frame in frames:
            ev, data = None, None
            for line in frame.splitlines():
                if line.startswith("event:"):
                    ev = line[6:].strip()
                elif line.startswith("data:"):
                    data = json.loads(line[5:].strip())
            if ev == "status":
                status_events.append(data)
        self.assertEqual([e["status"] for e in status_events],["ACCEPTED","READY","PICKED_UP","DELIVERED"])
        for e in status_events:
            self.assertEqual(e["order_id"],oid)
            self.assertNotIn("rider_id",e)
            self.assertNotIn("location",e)
            self.assertNotIn("eta_seconds",e)

if __name__=="__main__":
    unittest.main()
