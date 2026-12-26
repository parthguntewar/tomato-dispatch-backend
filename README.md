# Tomato Dispatch

An API-first order and rider dispatch service. Python 3.12 and SQLite with R*Tree support are the only runtime requirements. The HTTP API, durable dispatch worker and SSE gateway run in one process.

## Run locally

```sh
python -m unittest discover -s tests -v
ENABLE_EVAL_ACTORS=true python -m tomato
```

In PowerShell use `$env:ENABLE_EVAL_ACTORS="true"` followed by `python -m tomato`. Visit [API docs](http://localhost:8000/docs), [OpenAPI JSON](http://localhost:8000/openapi.json) or [health](http://localhost:8000/health).

Alternatively run `docker compose up --build`. Compose enables the evaluation endpoints and persists the database in a named volume.

Run the simulator against a running evaluation instance

```sh
python scripts/simulate.py --orders 200 --riders 100
```

The simulator creates actors, pays for orders, advances their status, moves riders every five seconds and accepts and completes offers. Use `--url` for a remote instance. It requires the evaluation flag and the matching webhook secret.

## API and authentication

Send `Authorization: Bearer <JWT>` for authenticated routes. Tokens use HS256, a subject, role and expiry. The evaluation endpoint returns tokens for test actors. For normal provisioning, set `JWT_SECRET`, generate an admin token with `python -m tomato.admin_token`, and call `POST /api/admin/actors` with `{"role":"rider","location":{"lat":51.5,"lng":-0.12},"capacity":2}`. The response contains the actor ID and token. Repeat for customers and restaurants. Protect and rotate the signing secret and distribute actor tokens securely. Production identity verification and token refresh should be integrated with an identity provider.

| Route | Access | Body or result |
| --- | --- | --- |
| POST /api/orders | customer | `{"restaurant_id":"…","total":1200,"delivery_location":{"lat":51.5,"lng":-0.12}}` and required `Idempotency-Key` |
| POST /api/orders/:id/status | restaurant, assigned rider, admin | `{"status":"ACCEPTED"}` |
| GET /api/orders/:id | order participants, admin | Order with id, status, total, paid and rider_id |
| POST /api/riders/:id/location | own rider | `{"lat":51.5,"lng":-0.12}` |
| GET /api/riders/:id/offers | own rider | `{"offers":[{"offer_id":"…","order_id":"…"}]}` |
| POST /api/riders/:id/offers/:offerId/accept | own rider | Empty JSON object or no body |
| GET /api/orders/:id/track | order participants, admin | SSE snapshot, status, assignment and location events |
| POST /api/payments/webhook | signed provider | Signed raw JSON payment event |
| POST /api/support/ask | customer, admin | `{"order_id":"…","question":"Why is my order late?"}` |
| POST /api/eval/actors | evaluation flag only | `{"riders":100,"restaurants":1,"customers":1,"near":{"lat":51.5,"lng":-0.12},"rider_capacity":2}` |

Amounts are integer minor currency units. The mock accepts the supplied total. A production checkout should calculate prices from a trusted menu and currency ledger. Idempotency keys are scoped to the customer. Reusing a key with a different body returns 409. Errors have the shape `{"error":{"code":"…","message":"…"}}`.

### Payment

Send `{"id":"evt-1","type":"payment.succeeded","data":{"order_id":"…","amount":1200}}` to the webhook. Set `X-Signature` to `t=<unix seconds>,v1=<hex HMAC-SHA256>`. Sign the exact bytes of `<t>.<raw body>` with `PAYMENT_WEBHOOK_SECRET`. Signatures older than five minutes or from the future beyond that window are rejected. Event IDs are unique, and an identical replay returns success with `duplicate:true` without applying it again. Conflicting replays and mismatched amounts are rejected. The evaluation secret is `whsec_aiopen_r2_test`.

### State and dispatch

The legal path is PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED. Restaurant acceptance requires successful payment. Customers can cancel a PLACED order. Restaurants and admins can cancel before pickup. Only the assigned rider or an admin can mark pickup and delivery.

The READY transaction inserts a durable dispatch job. The HTTP handler never selects a rider. The worker claims and processes each due job in a SQLite `BEGIN IMMEDIATE` transaction. The R*Tree limits candidates to a geographic bounding box, then haversine distance selects the nearest eligible rider within the configured radius. A pending offer reserves one capacity slot. A partial unique index permits only one pending offer per order. Acceptance checks the offer deadline, rider freshness, order state and capacity inside the same write transaction. Assignment and event publication commit together. Repeating an accepted offer is safe.

An offer expires after 30 seconds. A due job expires it and tries the next rider. An acceptance after the deadline returns 409 even if the worker has not yet processed the expiry. Recently offered riders are excluded for 120 seconds. If no rider is available, the job retries after two seconds. The 60-second freshness cutoff excludes silent riders from dispatch and acceptance.

SQLite WAL allows concurrent readers and serializes short writes. Rider pings update the latest position and R*Tree entry in one transaction. At 100 riders, five-second pings produce about 20 location writes per second. The service stores latest positions rather than an unbounded location history. For multiple replicas or substantially higher write rates, migrate the same transaction boundaries to PostgreSQL with PostGIS and row locks, and use a shared queue and event bus. Do not run independent copies against separate SQLite files.

### Tracking and support

Connect to `GET /api/orders/:id/track` with the bearer header. SSE emits a snapshot followed by durable events with IDs. Reconnect with `Last-Event-ID` to replay events. A heartbeat is sent every 15 seconds. ETA uses straight-line distance at 5.5 m/s and a 90-second pickup allowance before pickup. It is an estimate and does not account for road traffic. A routing provider can replace this calculation.

Support invokes authorized order tracking and delay classification tools. Its response is rendered from those facts. A stage older than ten minutes is flagged late, with the current stage as the reason. This is a stage-based classification and does not claim a specific traffic or kitchen incident. The same classification is returned for operations. Optionally set `OPENAI_API_KEY` and `SUPPORT_MODEL` for model-selected tool calls. Only the question is sent to the model. If the provider is unavailable, local intent routing is used. The model cannot supply order facts or select another order.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| HOST / PORT | 127.0.0.1 / 8000 | HTTP listener |
| DB_PATH | data/tomato.db | Persistent SQLite file |
| JWT_SECRET | local development value | JWT signing key, 32+ characters in production |
| PAYMENT_WEBHOOK_SECRET | test secret | HMAC key |
| ENABLE_EVAL_ACTORS | false | Set to `true` for test actor creation |
| DISPATCH_RADIUS_METERS | 5000 | Maximum assignment radius |
| ENVIRONMENT | unset | `production` enforces secret configuration |
| OPENAI_API_KEY / SUPPORT_MODEL | unset / gpt-4o-mini | Optional model tool selection |

## Deployment

The Dockerfile runs as a non-root user and stores data under `/data`. The included `render.yaml` defines a single web service with a persistent disk, a generated JWT secret and the requested evaluation webhook secret. Connect the public repository to Render and apply the blueprint. The blueprint uses a paid starter service and disk. Evaluation actor creation is intentionally enabled for testing. Disable it and rotate the test webhook secret for a real deployment. Place the service behind TLS and configure proxy streaming timeouts for SSE. Back up the persistent database using SQLite's online backup mechanism.

The built-in HTTP server is intended for this self-contained deployment and evaluation. For production traffic, add a hardened HTTP ingress, monitoring, database backups, retention for events and stronger identity provisioning. Rate limits are per connection IP in memory, so behind a proxy configure ingress limits separately.

## Verification

The test suite exercises HTTP auth, idempotency, signature rejection, state transitions, concurrent dispatch and acceptance, capacity, expiry, offline riders, location and grounded support. CI runs it on every push and pull request. The simulator exercises the full queue and worker through the public API.
