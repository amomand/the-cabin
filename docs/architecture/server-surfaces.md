# Server surfaces

`server/app.py` exposes the same game over two transports. Both drive the same
`WebGameSession` through the same decoder (`decode_turn_message` in
`server/protocol.py`), so a given input sequence produces identical
`RenderFrame`s on either, and a malformed message is narrated identically on
either. `tests/server/test_http_api.py` asserts both directly.

Parity is at the turn layer, not the transport layer. Session lifetime, error
signalling, and authentication differ by design; those differences are
documented below.

## WebSocket: `/ws`

`game.html` and `play.html` share the browser client in `assets/site/game.js`.
The server sends the intro frame on connect. During the opening, an early
tap or keypress reveals the text locally. Once the text is visible, the next
tap or keypress sends a single acknowledgement. The server answers each
message with a frame and releases the session when the socket closes.

Protected by an `Origin` allowlist (`CABIN_ALLOWED_ORIGINS`), because a browser
attaches ambient credentials to cross-site WebSocket handshakes.

## HTTP: `/session` and `/session/turn`

For native clients. iOS suspends a backgrounded app within seconds and kills
its sockets, so a WebSocket run would end at the first phone lock. The protocol
is strictly request → response, so plain HTTP carries it with no reconnect
logic and no socket to lose.

```
POST /session
  {"client_id": "<optional stable identity>"}
  → 200 {"token": "...", "frame": {...}}

POST /session/turn
  Authorization: Bearer <token>
  {"type": "input", "text": "look", "turn_id": 1}
  or {"type": "keypress", "turn_id": 2}
  → 200 {...frame...}
```

Native clients send a positive, monotonically increasing `turn_id`. The server
caches the most recent id, decoded input, and rendered frame under the session
lock. Repeating that id with the same input replays the exact frame without
advancing the run; the next integer advances normally; a stale, skipped, or
reused id with different input is refused as a broken message. This makes a
lost mobile response safe to retry, including when the retry arrives while the
original is still executing. Omitting `turn_id` preserves the original
non-idempotent behaviour for the WebSocket and older native clients.

A game-over frame still releases its session slot immediately. The store keeps
only that terminal id, input, and frame as a short-lived replay tombstone, so a
lost final response can be recovered without keeping the ended game or its save
directory live.

The token travels in the `Authorization` header rather than the path, so it
stays out of the request line that servers and proxies log by default. That is
a meaningful reduction, not a guarantee: anything configured to log headers
still sees it.

Errors answer with an HTTP status and a narrated body,
`{"type": "error", "message": "..."}`. No client ever sees framework text.

- `400` malformed body, unusable identity, unknown message type, overlong input
- `403` refused `Origin`
- `404` unknown, expired, or absent token (a missing `Authorization` header is
  answered exactly like a wrong one, so probing cannot distinguish them)
- `409` the identity's existing session is mid-turn; retry when it lands
- `413` body over `MAX_BODY_BYTES`
- `429` at capacity, or rate limited
- `500` a turn raised; the session is released rather than left wedged

Both surfaces enforce the same `Origin` allowlist. The HTTP token is not an
ambient credential, so cross-site request forgery cannot reach a session, but
`POST /session` is reachable without one; opening a session is free, but its
subsequent free-text turns can cost model credit. The allowlist stops an
arbitrary page minting sessions, not
to protect an existing one.

Bodies are read in chunks against `MAX_BODY_BYTES`, and a create reserves its
session slot in the same breath as the capacity check, before the body is read.
Separating those two by an await is what lets concurrent creates all pass a
stale check and overshoot the cap. A create that then fails validation hands
the slot back but keeps its attempt against the per-minute limit, so malformed
bodies are not a free way to probe the endpoint.

### Session lifetime

Sessions live in an in-memory store keyed by token
(`server/session_store.py`), not tied to any connection. A session is released
when it goes idle past `RateLimiter.session_timeout` (default an hour) or when
a frame comes back `game_over`. Expiry is checked on token lookup as well as in
the sweep, so a token cannot be revived by arriving between sweeps. A turn in
progress holds the session open: an in-flight counter blocks expiry, so a slow
model call cannot have the session released out from under it.

Turns are serialised per session by a lock: a double-tapped send must not run
two turns against the same mutable game state. The idempotency check happens
inside that lock, after any original with the same id has cached its frame.

A `client_id` may hold only one live session at a time. Creating a second one
retires the first, because two sessions writing the same durable save directory
would corrupt each other's saves. If the first is midway through a turn the
create is refused with a `409` instead: retiring it there would leave its
executor still writing the directory the new session is about to claim, which
is the corruption exclusivity exists to prevent. A turn is one model call, so
the client simply retries.

### Saves

Without a `client_id`, a session keeps the throwaway save directory
`WebGameSession` gives itself, deleted when the session is released. That is
the browser's behaviour, unchanged: cleanup simply moved from disconnect to
expiry.

With a `client_id`, saves land in a durable directory that survives session
expiry, so `save` and `load` work across days of phone playtesting. The
identity is hashed (sha256) rather than used as a path segment, so no client
string ever reaches the filesystem. It is a bearer secret in its own right -
anyone holding it can read and overwrite those saves - so it must be 16 to 128
characters of `[A-Za-z0-9._-]`, and a client should generate it once and keep
it somewhere private (on iOS, the keychain).

Durable directories untouched for `CABIN_SAVE_RETENTION_DAYS` (default 30) are
pruned on a timer. Retention is measured from the newest save file in the
directory, and directories belonging to live sessions are excluded from the
sweep outright, so a player mid-run is never collected out from under. A
retention of `0` disables pruning rather than deleting everything.

## Deployment requirements

### Model spending and abuse limits

Both transports share the model transport's daily allowance. `fly.toml` sets
`CABIN_MODEL_DAILY_CALL_LIMIT=20` and stores the counter in
`CABIN_MODEL_BUDGET_PATH=/data/model-budget.sqlite3` on the durable volume.
Each provider attempt reserves a slot atomically before the network call,
including transient-error and malformed-response retries. Reservations are
not refunded. The allowance renews at UTC midnight and survives restarts and
deployments. Exhaustion, invalid configuration or unavailable storage uses the
existing rule-based fallback; cached and deterministic answers use no slots.
Zero means no paid requests. Leaving both settings absent preserves local and
embedded play; setting only one fails closed.

This is a request allowance, not a monetary cap. At the current default model
and an approximately 1,500-token input, a full 1,024-token response costs about
$0.01324, so 20 attempts a day are approximately $8.21 over 31 days. Input size,
model and pricing can change; keep a separate $10 monthly limit on the game's
Anthropic workspace, including its phone credentials. Phone-local requests
do not use the server counter. Budget alerts alone are not enforcement. Any
retained OpenAI key needs a project hard limit; remove unused provider keys.
Reassess the daily allowance when changing models or the monthly budget.

Rate limits group IPv6 clients by /64 (IPv4-mapped addresses share their IPv4
bucket), and allow at most three concurrent sessions per bucket, across both
transports. Native clients may still omit Origin. Clients continue to connect
directly to Fly; these protections do not depend on Cloudflare.

### Hosting

The model key for the configured provider is a deployment secret
(`ANTHROPIC_API_KEY` for the default); without it every free-text turn silently
falls back to rule-based replies. Model settings are not in `fly.toml`, so the
deployment inherits the defaults in `game/config.py`.

The HTTP surface holds state the WebSocket surface did not, so the deployment
has to hold it too. `fly.toml` meets both requirements:

- The machine stays running: `auto_stop_machines = "off"` with
  `min_machines_running = 1`. Auto-stop fires when the last request drains,
  which is exactly what a backgrounded phone looks like, and every in-memory
  session dies with the machine. All surfaces share the one always-on
  machine; splitting the browser surface onto a cheaper auto-stopping
  deployment was considered and rejected as two deployments to reason about.
- `CABIN_SAVE_ROOT` points at `/data/saves`, on the `cabin_data` volume
  mounted at `/data`. Without a volume it would resolve under the container
  filesystem, and "durable" saves would last only until the next deploy.

Operational notes:

- The volume is one-time setup per app, before the first deploy of this
  config: `fly volumes create cabin_data --region ams --size 1`. Nothing on
  it needs pre-creating; `SaveManager` creates directories on save.
- Run exactly one machine (`fly scale count 1`). Volumes pin machines, a
  second machine would get its own empty volume and see none of the saves,
  and the app is single-worker stateful by design.
- Deploys still restart the machine. Live sessions do not survive a deploy;
  durable saves on the volume do. That is the contract the client is built
  for: recreate the session, `load` the save.
- `www.the-cabin.fi` reaches the machine through Cloudflare's proxy with SSL
  Full (strict), so Fly cannot renew its origin certificate for that host by
  the usual TLS handshake. Keep the `_acme-challenge.www` CNAME and
  `_fly-ownership.www` TXT records that `fly certs setup www.the-cabin.fi`
  prints; without them renewal stalls unannounced and Cloudflare answers 525
  once the certificate expires. The bare `the-cabin.fi` is a Cloudflare
  redirect to `www` and needs no Fly certificate.
  `.github/workflows/site-check.yml` checks the site, the redirect and the
  origin certificate's expiry daily.

The image includes `robots.txt`: public pages allow search and assistant
reading, with training crawlers excluded. Static pages receive a Content
Security Policy whose script hashes are derived from the shipped HTML. It
permits the existing inline styles, images, story fetches and game WebSocket.
