import json

ROUTES = {
 "/api/auth/register":{"post":("Register a user account",False)},
 "/api/auth/login":{"post":("Sign in with email and password",False)},
 "/api/auth/me":{"get":("Read authenticated user profile",True)},
 "/api/orders":{"post":("Create an order",True)},
 "/api/orders/{id}":{"get":("Read an order",True)},
 "/api/orders/{id}/status":{"post":("Transition order status",True)},
 "/api/orders/{id}/track":{"get":("Stream tracking events using SSE",True)},
 "/api/riders/{id}/location":{"post":("Update rider location",True)},
 "/api/riders/{id}/offers":{"get":("List active rider offers",True)},
 "/api/riders/{id}/offers/{offerId}/accept":{"post":("Accept a live offer",True)},
 "/api/payments/webhook":{"post":("Receive signed payment event",False)},
 "/api/support/ask":{"post":("Answer a grounded order question",True)},
 "/api/eval/actors":{"post":("Create evaluation actors when enabled",False)},
 "/api/admin/actors":{"post":("Register an actor",True)},
 "/health":{"get":("Service health",False)}
}

SCHEMAS = {
 "/api/auth/register":{"email":"string","password":"string","role":"string","location":"object","capacity":"integer"},
 "/api/auth/login":{"email":"string","password":"string"},
 "/api/orders":{"restaurant_id":"string","total":"integer","delivery_location":"object"},
 "/api/orders/{id}/status":{"status":"string"},
 "/api/riders/{id}/location":{"lat":"number","lng":"number"},
 "/api/payments/webhook":{"id":"string","type":"string","data":"object"},
 "/api/support/ask":{"order_id":"string","question":"string"},
 "/api/eval/actors":{"riders":"integer","restaurants":"integer","customers":"integer","near":"object","rider_capacity":"integer"},
 "/api/admin/actors":{"role":"string","location":"object","capacity":"integer"}
}

def spec():
    paths = {}
    for path, methods in ROUTES.items():
        paths[path] = {}
        for method,(summary,auth) in methods.items():
            op = {"summary":summary,"responses":{"200":{"description":"Success"},"400":{"description":"Invalid request"},"401":{"description":"Unauthorized"},"409":{"description":"Conflict"}}}
            if auth:
                op["security"] = [{"bearerAuth":[]}]
            params = [{"name":v,"in":"path","required":True,"schema":{"type":"string"}} for v in ("id","offerId") if "{"+v+"}" in path]
            if path == "/api/orders":
                params.append({"name":"Idempotency-Key","in":"header","required":True,"schema":{"type":"string"}})
            if path == "/api/payments/webhook":
                params.append({"name":"X-Signature","in":"header","required":True,"schema":{"type":"string"}})
            if params:
                op["parameters"] = params
            if method == "post" and path in SCHEMAS:
                props = {k:{"type":v} for k,v in SCHEMAS[path].items()}
                op["requestBody"] = {"required":True,"content":{"application/json":{"schema":{"type":"object","properties":props}}}}
            if path.endswith("/track"):
                op["responses"]["200"]["content"] = {"text/event-stream":{"schema":{"type":"string"}}}
            paths[path][method] = op
    return {"openapi":"3.0.3","info":{"title":"Tomato Dispatch","version":"1.0.0"},"paths":paths,
            "components":{"securitySchemes":{"bearerAuth":{"type":"http","scheme":"bearer","bearerFormat":"JWT"}}}}

HTML = """<!doctype html><html><head><title>Tomato API</title><link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css"></head><body><div id="swagger-ui"></div><p><a href="/openapi.json">OpenAPI JSON</a></p><script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script><script>if(window.SwaggerUIBundle) SwaggerUIBundle({url:'/openapi.json',dom_id:'#swagger-ui'});</script></body></html>"""
