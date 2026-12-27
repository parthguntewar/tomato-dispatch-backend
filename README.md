# Tomato Dispatch

An API-first order and rider dispatch service using Python 3.12 and SQLite with R*Tree support.

## Architecture

- The Order API validates JWT roles, idempotency keys, payment and state transitions.
- A SQLite WAL database stores orders and durable jobs. A background thread processes dispatch jobs after an order becomes READY.
- An R*Tree indexes rider positions. Haversine distance ranks eligible riders within the dispatch radius.
- The SSE gateway streams order and location events with a distance-based ETA.
- Support reads authorized order data through local tools. An optional OpenAI tool-calling loop uses the same facts and validates its final answer.

## Run locally

```powershell
$env:ENABLE_EVAL_ACTORS="true"
python -m tomato
```

Open [Dispatch Studio](http://localhost:8000/) or [API docs](http://localhost:8000/docs). The studio also lives at `/ui`. Alternatively, run `docker compose up --build` for an evaluation instance with a persistent volume.

In the studio, spawn actors, place an order, trigger mock payment, then use the status buttons to accept and mark it ready. Accept the rider offer in the dispatch console and advance pickup and delivery. The tracker streams updates and the support drawer answers questions about the selected order. Location pings can be sent manually or every five seconds. Actor credentials stay in the browser session. Mock payment uses the public evaluation secret and requires HTTPS or localhost.

## API

Authenticated routes require `Authorization: Bearer <JWT>`. Orders use integer minor currency units. Create orders with an `Idempotency-Key` header.

| Method | Path | Access / purpose |
| --- | --- | --- |
| POST | `/api/auth/register` | Public, register customer/restaurant/rider (scrypt) |
| POST | `/api/auth/login` | Public, sign in and issue HS256 JWT (IP + email rate-limited) |
| GET | `/api/auth/me` | Authenticated user profile |
| POST | `/api/orders` | Customer, create order |
| POST | `/api/orders/:id/status` | Authorized participant, transition status |
| GET | `/api/orders/:id` | Order participant or admin |
| GET | `/api/orders/:id/track` | Order participant or admin, SSE stream |
| POST | `/api/riders/:id/location` | Rider, update own position |
| GET | `/api/riders/:id/offers` | Rider, list active offers |
| POST | `/api/riders/:id/offers/:offerId/accept` | Rider, accept offer |
| POST | `/api/payments/webhook` | Signed payment event |
| POST | `/api/support/ask` | Customer or admin, grounded support |
| POST | `/api/admin/actors` | Admin, provision an actor |
| POST | `/api/eval/actors` | Evaluation only, enabled by environment flag |
| GET | `/docs` | Swagger UI |
| GET | `/openapi.json` | OpenAPI specification |
| GET / HEAD | `/health` | Health check |

### Tracking events

The stream starts with a snapshot. Subsequent `status`, `assignment`, `location` and `payment` events have IDs. Reconnect with `Last-Event-ID` to replay events. Heartbeats are sent every 15 seconds.

```text
event: snapshot
data: {"order_id":"…","status":"READY","rider_id":"…","location":{"lat":51.5,"lng":-0.12,"timestamp":1700000000},"eta_seconds":180}

id: 42
event: location
data: {"order_id":"…","status":"READY","rider_id":"…","location":{"lat":51.501,"lng":-0.12,"timestamp":1700000005},"eta_seconds":170}
```

### Payments

Send `{"id":"evt-1","type":"payment.succeeded","data":{"order_id":"…","amount":1200}}`. Sign the exact raw body with HMAC-SHA256 over `<unix seconds>.<raw body>`. Set `X-Signature: t=<unix seconds>,v1=<hex digest>`. Identical replays are no-ops. Restaurant acceptance requires successful payment.

## Configuration and deployment

| Variable | Deployment value |
| --- | --- |
| `ENVIRONMENT` | `production` on Render |
| `JWT_SECRET` | Render generates a 256-bit value. Production requires at least 32 characters |
| `PAYMENT_WEBHOOK_SECRET` | `whsec_aiopen_r2_test` for evaluation |
| `ENABLE_EVAL_ACTORS` | `true` for evaluation |
| `DB_PATH` | `/tmp/tomato.db` on Render free, using ephemeral storage |
| `HOST` / `PORT` | Docker sets `0.0.0.0`; Render supplies `PORT` |
| `OPENAI_API_KEY` / `SUPPORT_MODEL` | Optional model access and model name |
| `DISPATCH_RADIUS_METERS` | Optional, defaults to 5000 |

Create a Render Blueprint from this repository and branch `main`. The blueprint provisions a free web service with health checks at `/health`. Its SQLite data can be lost on restart or redeploy. Evaluation actor creation and the public test webhook secret are intended for testing only. Disable the hook and rotate the webhook secret for real traffic.

## Tests and simulation

```powershell
python -m unittest discover -s tests -v
$env:ENABLE_EVAL_ACTORS="true"
python -m tomato
```

In a second terminal, run the paced simulation against the local instance

```powershell
python scripts/simulate.py --orders 300 --riders 100 --duration 120 --db data/tomato.db
```

The simulator pings every five seconds, deliberately tests one expired offer and audits assignment history using a read-only connection to the server database. Set `--db` to the actual database path if it differs.

### Verified local run

300/300 delivered in 125.83s (7,134 API requests), 0 stuck, 0 double assignments, 0 capacity violations, 0 HTTP 5xx, 0 unexpected errors and 0 worker failures. API latency was p50 **31.54 ms**, p95 **82.11 ms** and p99 **821.79 ms**. One late acceptance returned 409. 21 unit and integration tests passed. Latency varies by environment.

### Bonus & security

- **Rate limiting** is active with real-client IP keying (`X-Forwarded-For`), `429` + `Retry-After` responses, strict per-IP/per-email login limits, and exemptions for `/health`, `/docs`, `/openapi.json`, and UI routes. Batching and surge-aware assignment are not implemented.
- **Dispatch Studio UI** (`/`, `/ui`) includes a Leaflet + OpenStreetMap map with OSRM Bengaluru road-snapped routing (and pre-baked fallback geometry), one-click **Run Quick Demo**, a horizontal 5-step stepper, a floating AI support drawer, and a **Sign In / Sign Up** modal backed by `scrypt` + hardened HS256 JWTs.
- **Security headers**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, HSTS behind HTTPS, strict CSP (`frame-ancestors 'none'`, zero `unsafe-inline`/`unsafe-eval`), and `Referrer-Policy: strict-origin-when-cross-origin` on `/` and `/ui` (`no-referrer` on API routes).

## Design Notes

1. **Double assignment** — `BEGIN IMMEDIATE` serializes dispatch and acceptance. A partial unique index allows one pending offer per order. Pending offers reserve capacity, and acceptance rechecks order state, freshness and capacity.
2. **Late acceptance** — The API checks the 30-second deadline inside the transaction and returns 409 after expiry. The worker offers the order to another eligible rider.
3. **Location writes** — Each ping updates the latest position and R*Tree in one transaction. Riders unseen for 60 seconds are excluded from dispatch and acceptance. At 100 riders, five-second pings produce about 20 location writes per second.
