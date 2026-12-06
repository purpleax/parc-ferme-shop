# Parc Fermé — Demo Ecommerce Store

A flagship, design-forward, **API-first** ecommerce demo store built for security
demonstrations: CDN caching, WAF, bot management, API discovery, rate limiting,
logging and abuse scenarios. The storefront is **Parc Fermé**, a fictional
authenticated Formula 1 memorabilia house. Everything is fictional — no real
products, payments or personal data.

**Stack:** React 18 + Vite + TypeScript + Tailwind v4 (frontend) ·
Node.js + Express 4 + TypeScript (API) · SQLite via the built-in `node:sqlite`
module (no native build step) · JWT auth · mock payments · OpenAPI/Swagger docs.

---

## Quick start (local, no Docker)

**Requirement: Node.js 22.5 or newer** (`node -v` to check). Nothing else.

> **Run every command in this README from the repo root** (`parc-ferme-shop/`) unless a
> step says otherwise — the root `npm run …` scripts fan out to `server/` and `client/`
> for you. Commands that hit the API (`npm run demo`, `npm run simulate`, `curl …`) need
> the server running first (`npm run dev`).

```bash
npm run setup         # installs root, server and client dependencies
npm run seed          # creates server/data/store.db with demo data
npm run fetch-images  # (optional) downloads real F1 photos from Wikimedia Commons
npm run fetch-champions  # (optional) downloads World Champion headshots (Wikimedia Commons)
npm run dev           # starts API (:4000) and frontend (:5173) together
```

Most product photos are committed to the repo in `server/public/products/`.
`npm run fetch-images` fills any gaps with openly-licensed images from Wikimedia
Commons (attribution recorded in `server/public/products/sources.json`); it skips
every product that already has a photo in any supported format, so it never
overwrites supplied images. The step is optional and re-runnable — any product
without a photo automatically falls back to generated SVG artwork, so the store
is fully functional without it.

### Providing your own product images

Photos are resolved from a product's `image_seed` (which equals the slugified product
name): `imageUrl()` serves `server/public/products/<seed>.<ext>` for the first of
`.jpg`, `.jpeg`, `.png`, or `.webp` that exists, otherwise the generated SVG. Images are
committed to the repo (baked into the Docker image), so they persist across redeploys.

To add or replace a photo:

1. Save the image named by the product's **SKU** — e.g. `PF-HE-001.png` (SKUs are in
   [`server/src/seed.ts`](server/src/seed.ts)). Any of the four formats above works.
2. Find the product's slug from its name with the same rule the app uses —
   lowercase, and every run of non-alphanumerics becomes a single `-`
   (e.g. `1992 Monza Podium Replica Helmet` → `1992-monza-podium-replica-helmet`).
3. Put the file at `server/public/products/<slug>.<ext>`, commit it, and redeploy.
   For a brand-new product, add it to the `products` array in `seed.ts` too.

### Providing your own driver headshots

The World Champion headshots on the Champions page work the same way. The client
requests `/api/images/champions/<slug>.jpg`, and the server serves
`server/public/champions/<slug>.<ext>` for the first of `.jpg`, `.jpeg`, `.png`, or
`.webp` that exists (falling back to a generated SVG avatar).

1. Save the image named **`firstname-lastname.<ext>`** — e.g. `lando-norris.png`.
   The canonical slug per champion is the `slug` field in
   [`client/src/data/champions.ts`](client/src/data/champions.ts) (mind the multi-part
   names: `juan-manuel-fangio`, `giuseppe-farina`).
2. Put the file at `server/public/champions/<slug>.<ext>`. If it replaces a
   Wikimedia photo, delete the old `.jpg` (jpg wins the extension race) and remove
   that driver's entry from `server/public/champions/sources.json`.
3. Commit and redeploy. `npm run fetch-champions` skips any driver who already has
   a photo in any format, so it will never overwrite a supplied image.

Then open:

| URL | What |
|---|---|
| http://localhost:5173 | The storefront |
| http://localhost:4000/api/docs | Swagger UI (interactive API docs) |
| http://localhost:4000/api/health | API health check |

### Demo credentials

| Role | Email | Password |
|---|---|---|
| **Admin** | `admin@parcferme.dev` | `Admin123!` |
| **Customer** | `ava@demo.dev` | `Customer123!` |

(Three more seeded customers — `noah@demo.dev`, `imani@demo.dev`,
`lucas@demo.dev` — all use `Customer123!`.)

> These passwords apply to **local dev/test only**. In production the admin
> password comes from `ADMIN_PASSWORD` (or is randomly generated and logged on
> first seed), so `Admin123!` is not valid on a real deployment.

### Test credit cards (mock payments only)

| Number | Result |
|---|---|
| `4242 4242 4242 4242` | Payment succeeds |
| `4000 0000 0000 0002` | Declined (`card_declined`, HTTP 402) |
| `4000 0000 0000 9995` | Declined (`insufficient_funds`, HTTP 402) |

Any **future** expiry and any 3–4 digit CVC. Card data is Luhn-validated, used to
derive brand + last4, and **immediately discarded** — it is never stored or logged.

### Test gift cards (mock)

The last four digits encode the dollar balance. Check a balance at `/gift-cards`, or
apply one at checkout (it's subtracted from the amount charged). You can also **buy** a
gift card on `/gift-cards` — a mock payment mints a new funded `PF-GIFT-XXXX-XXXX` code.

| Code | Result |
|---|---|
| `PF-GIFT-FULL-0250` | Valid · $250.00 balance |
| `PF-GIFT-GOLD-0100` | Valid · $100.00 balance |
| `PF-GIFT-MINI-0025` | Valid · $25.00 balance |
| `PF-GIFT-ZERO-0000` | Out of credit — balance check shows $0.00, but rejected at checkout (`GIFT_CARD_EMPTY`) |
| `PF-GIFT-VOID-0000` | Denied — voided card (HTTP 409) |

Any other `PF-GIFT-…` code is unknown (HTTP 404). Balances are static (never
decremented) — the cards are reusable by design.

### Test promo codes (mock)

Validate a code at checkout (the "apply promo code" field) or via
`POST /api/checkout/promo`. A valid code's discount is taken off the amount charged
at payment, before any gift card.

| Code | Result |
|---|---|
| `PITSTOP10` | Valid · 10% off |
| `DRS15` | Valid · 15% off |
| `BOXBOX` | Valid · $20 off |
| `PODIUM25` | Valid · 25% off, orders over $200 only (`PROMO_MIN_SUBTOTAL` below that) |
| `GRIDGONE` | Expired — denied (HTTP 409) |

Any other code is unknown (HTTP 404). Nothing is decremented — codes are reusable.

---

## 1. Architecture

```
┌────────────────────┐         ┌─────────────────────────────────┐
│  React SPA (Vite)  │  /api/* │  Express API (TypeScript, tsx)  │
│  localhost:5173    ├────────►│  localhost:4000                 │
│  Tailwind v4       │  proxy  │                                 │
└────────────────────┘         │  • requestId + security headers │
                               │  • structured request logging   │
                               │  • JWT auth (scrypt hashes)     │
                               │  • Zod validation everywhere    │
                               │  • Swagger UI at /api/docs      │
                               └───────────────┬─────────────────┘
                                               │ node:sqlite (built-in)
                                       ┌───────▼────────┐
                                       │ SQLite (WAL)   │
                                       │ server/data/   │
                                       └────────────────┘
```

Design decisions that matter for a security demo:

- **Every meaningful frontend action is an API call** — browsing, search, cart,
  checkout, payment, admin CRUD. Nothing is faked client-side, so proxies, WAFs
  and API-discovery tools see a realistic, varied traffic shape (~44 endpoints).
- **Request tracing:** every response carries `X-Request-Id` (honours an inbound
  `X-Request-Id` header, so CDN/WAF-injected IDs propagate; malformed values —
  anything beyond 64 chars of `[A-Za-z0-9_.-]` — are replaced with a fresh UUID
  rather than echoed into logs). Errors echo the id.
- **Logging:** every API request is logged as a console line *and* a JSON line in
  `server/logs/api.log` (timestamp, request id, method, path, status, duration,
  ip, user id, role, user-agent) — easy to tail during demos or ship to a SIEM.
  The file is capped: at `LOG_MAX_BYTES` (50 MB by default) it is renamed to
  `api.log.1`, replacing the previous one, so it never uses more than twice that.
  A log file that can't be written turns file logging off; it never stops the API.
- **Rate limiting is handled at the edge** (Fastly), not in the app — the API
  applies no request throttling of its own, keeping the origin a clean target for
  edge-side rate-limiting and bot-management demos.
- **Honeypot & shadow surface (for Bot Management + API Discovery demos):** a
  handful of real routes are served but deliberately kept **out** of the OpenAPI
  spec (`server/src/routes/shadow.ts`):
  - `GET /api/special-offers` — a pure honeypot. It is `Disallow`-ed in
    `robots.txt` and linked only from a visually-hidden footer element, so no
    human reaches it; a link-following or robots-reading bot does. Responses
    carry an `X-Trap: honeypot` header and each hit logs a distinctive line —
    match either in an NGWAF rule for a near-zero-false-positive bot signal.
  - `GET /api/v1/orders`, `GET /api/internal/metrics`, `GET /api/debug/config`
    — plausible "forgotten" surface (non-sensitive) for Fastly API Discovery to
    flag as unknown/undocumented APIs.

  The traffic simulator's `scraper` persona (on by default; `--no-scraper` to
  skip) reads `robots.txt`, walks into the honeypot, and probes this surface.
- **Cache-aware responses:** per-user and mutating API responses (`/api/admin/*`,
  `/api/auth/*`, `/api/cart/*`, `/api/orders/*`, `/api/payments/*`, and anything
  authenticated) are sent `Cache-Control: private, no-store` so a CDN never serves
  stale or cross-user data. (`private` is what Fastly's default VCL acts on — it
  ignores a bare `no-store` and falls back to its default TTL.) The public
  catalogue is deliberately left cacheable.
- **Cacheable image endpoints:** `/api/images/products/{seed}.jpg` serves real
  product photography and `/api/images/products/{seed}.svg` generates deterministic
  fallback art; `/api/images/champions/{slug}.jpg` serves the World Champion
  headshots used by the Champions page (with an `{slug}.svg` generated-avatar
  fallback) — all with `Cache-Control: public, max-age=86400, immutable`, ideal
  for demonstrating CDN cache hit ratios.
- **Consistent error envelope:** `{ "error": { "code", "message", "details?",
  "requestId" } }` with realistic status codes (400/401/402/403/404/409). A
  request the server can't read gets the same envelope: 400 for malformed JSON
  or a bad `%`-escape, 413 for a body over 100 kB, 415 for an unknown
  `Content-Encoding`. A 500 means a real fault.
- **Safe by default:** parameterised SQL everywhere, scrypt password hashes, JWT
  with server-side role checks on every admin route, strict input validation,
  soft deletes, no intentional vulnerabilities.
- **SQLite via `node:sqlite`** (Node ≥22.5): zero native dependencies, so
  installation never needs a compiler — important for handover machines and
  slim Docker images.
- `trust proxy` is enabled, so the API reads client IPs correctly behind a
  CDN/WAF.

### Money, orders, payments

Prices are integers in cents. Checkout: cart → `POST /api/orders` (creates a
`pending_payment` order with a snapshot of items + totals: 8% tax, $8 shipping,
free over $250) → `POST /api/payments/intent` → `POST /api/payments/{id}/confirm`
with the mock card → order becomes `paid`, stock decrements, cart empties.
A **promo code** and/or a **mock gift card** can be applied at checkout: `intent`
takes optional `promoCode` and `giftCardCode` and subtracts the promo discount (then
the gift-card balance) from the amount charged. Neither is decremented — both are
reusable by design.
Admins progress orders through `paid → shipped → delivered` (or `cancelled`).

### Storefront touches

Beyond the catalogue, the SPA has a few authenticity touches: a **"Paddock Notes"** blog
(`/journal`, cacheable content), a homepage **race-calendar banner** ("Next up: …") computed
from a client-side 2026 calendar, a **recently-viewed** rail (localStorage) that falls back to
**"Trending now"** for first-time visitors, and in-character empty states. Gift cards can be
**bought** on `/gift-cards` (mints a funded code) as well as checked and redeemed.

## 2. Project structure

```
├── package.json            # root scripts (setup/seed/fetch-images/spec/dev/test/demo/simulate)
├── scripts/
│   ├── demo.mjs            # end-to-end API smoke test (correctness gate)
│   ├── simulate.mjs        # multi-user traffic generator (API discovery/WAF demos)
│   ├── fetch-images.mjs    # one-time F1 photo downloader (Wikimedia Commons)
│   └── fetch-champions.mjs # one-time World Champion headshot downloader (Wikimedia Commons)
├── Dockerfile              # added last — see Docker section
├── docker-compose.yml
├── server/
│   ├── openapi.json        # static OpenAPI 3.0.3 spec (generated by `npm run spec`)
│   ├── openapi.yaml        # same spec as YAML
│   ├── src/
│   │   ├── index.ts        # entrypoint (auto-seeds empty DB)
│   │   ├── app.ts          # Express app assembly
│   │   ├── config.ts       # env-driven configuration
│   │   ├── db.ts           # node:sqlite wrapper + schema migration
│   │   ├── seed.ts         # demo catalogue, users, orders
│   │   ├── middleware.ts   # requestId, logging, auth, validation
│   │   ├── errors.ts       # ApiError + helpers
│   │   ├── openapi.ts      # OpenAPI spec source of truth (served at /api/docs)
│   │   ├── spec-cli.ts     # exports openapi.ts → openapi.json + openapi.yaml
│   │   └── routes/         # auth, catalog, images, cart, orders+payments,
│   │                       # admin, misc (health/newsletter)
│   ├── public/products/    # product photos (jpg/png) + sources.json attribution
│   ├── public/champions/   # World Champion headshots (jpg) + sources.json attribution
│   ├── test/api.test.ts    # 31 API tests (vitest + supertest, in-memory DB)
│   ├── data/store.db       # SQLite database (created by seed, gitignored)
│   └── logs/api.log        # JSON request log (created at runtime, gitignored)
└── client/
    └── src/
        ├── lib/            # api client, types, formatting, storage
        ├── context/        # Auth, Cart, Toast providers
        ├── components/     # Layout, ProductCard, ui kit, fx (hero interactions)
        ├── pages/          # Home, Shop, ProductDetail, Cart, Checkout,
        │   └── admin/      # OrderConfirmation, AccountOrders, Login/Register
        └── test/           # smoke tests
```

## 3. API overview

Full interactive docs: **http://localhost:4000/api/docs** (live spec at `/api/openapi.json`).

A static **OpenAPI 3.0.3** spec is also committed at
[`server/openapi.json`](server/openapi.json) and
[`server/openapi.yaml`](server/openapi.yaml) — import these into Postman, code
generators, an API gateway/WAF, or an API-discovery tool without running the
server. Regenerate them from the source (`server/src/openapi.ts`) any time with:

```bash
npm run spec      # writes server/openapi.json and server/openapi.yaml
```

| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/health` | — | Service health + seed status |
| `POST /api/auth/register` | — | Create customer account |
| `POST /api/auth/login` | — | Get JWT |
| `POST /api/auth/forgot-password` | — | Request a password reset link (always 200; no email sent — link is logged) |
| `POST /api/auth/reset-password` | — | Reset password with a token |
| `GET /api/auth/me` | JWT | Current user |
| `GET /api/categories` | — | Categories with product counts |
| `GET /api/posts` · `GET /api/posts/{slug}` | — | "Paddock Notes" blog (public, cacheable content) |
| `GET /api/products` | — | List/search/filter/sort/paginate products |
| `GET /api/products/featured` | — | Homepage featured set |
| `GET /api/search/suggest` | — | Typeahead suggestions (highest-volume / rate-limit target) |
| `GET /api/drops` | — | Limited drops (upcoming + live) — bot-management target |
| `GET /api/products/{slug}` | — | Product detail + related |
| `GET /api/products/{slug}/reviews` | — | List product reviews + summary |
| `POST /api/products/{slug}/reviews` | JWT | Post a review (UGC injection/spam demo target) |
| `GET /api/images/products/{seed}.svg` | — | Cacheable generated product art |
| `GET /api/images/champions/{slug}.jpg` | — | Cacheable World Champion headshot |
| `GET /api/images/champions/{slug}.svg` | — | Cacheable generated driver avatar (fallback) |
| `POST /api/cart` | — | Create anonymous cart |
| `GET/DELETE /api/cart/{cartId}` | — | Read / empty cart |
| `POST /api/cart/{cartId}/items` | — | Add item (stock-checked) |
| `PATCH/DELETE /api/cart/{cartId}/items/{itemId}` | — | Update qty / remove |
| `POST /api/orders` | JWT | Create order from cart |
| `GET /api/orders` · `GET /api/orders/{id}` | JWT | Order history (paginated: `page`, `pageSize` ≤ 50; newest first) / detail (ownership enforced) |
| `GET /api/track/{orderId}` | — | Public order tracking — status + city only, no PII (enumeration demo target) |
| `POST /api/payments/intent` | JWT | Create mock payment intent |
| `POST /api/payments/{id}/confirm` | JWT | Confirm with mock card (402 on decline) |
| `POST /api/newsletter` | — | Subscribe (bot demo target — rate limited at the edge) |
| `POST /api/contact` | — | Contact form (free-text WAF injection-sink demo target) |
| `POST /api/gift-cards/check` | — | Check a gift-card balance (carding demo target) |
| `POST /api/gift-cards/purchase` | JWT | Buy a gift card — mints a new funded code (mock payment) |
| `POST /api/checkout/promo` | — | Validate a promo code (code-brute-forcing demo target) |
| `GET /api/admin/stats` | admin | Dashboard metrics |
| `GET/POST /api/admin/products` · `PUT/DELETE /api/admin/products/{id}` | admin | Product management (soft delete) |
| `GET /api/admin/orders[?status=]` · `GET/PATCH /api/admin/orders/{id}` | admin | Order viewing + status updates |
| `GET /api/admin/customers` · `GET /api/admin/customers/{id}` | admin | Customer viewing |
| `POST /api/admin/reseed` | admin | Reset the demo data — wipes and rebuilds every table from the seed |

Every auth response carries an **`X-Auth-Event`** header so an edge WAF (Fastly
NGWAF ATO templated rules) can key off the origin's outcome: `login-success` /
`login-failure`, `register-success` / `register-failure`, and
`password-reset-attempt` / `password-reset-success` / `password-reset-failure`.
Every abuse-prone use case sets a matching outcome header on the same
`X-<Domain>-Event` convention, so a Fastly rule can key off the origin's verdict:
`X-Payment-Event` (card testing / CC-VAL), `X-Giftcard-Event` (gift-card / GC-VAL),
`X-Promo-Event` (promo-code guessing), `X-Review-Event` (review injection / spam),
`X-Track-Event` (order-ID enumeration), `X-Contact-Event` (contact-form injection / spam),
`X-Order-Event` (checkout), `X-Cart-Event` (add-to-cart), and `X-Newsletter-Event`
(signup spam). **See
[docs/OUTCOME-HEADERS.md](docs/OUTCOME-HEADERS.md)** for the full
table of headers → values → the Fastly rule each feeds.

### Example curl commands

```bash
# Health + tracing headers
curl -i http://localhost:4000/api/health

# Search the catalogue
curl 'http://localhost:4000/api/products?search=helmet&category=helmets&sort=price_asc'

# Log in and keep the token
TOKEN=$(curl -s -X POST http://localhost:4000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"ava@demo.dev","password":"Customer123!"}' \
  | sed 's/.*"token":"\([^"]*\)".*/\1/')

# Authenticated request
curl -H "Authorization: Bearer $TOKEN" http://localhost:4000/api/orders

# Admin (will 403 with a customer token — good authz demo)
curl -H "Authorization: Bearer $TOKEN" http://localhost:4000/api/admin/stats

# Validation error (structured 400)
curl -X POST http://localhost:4000/api/newsletter \
  -H 'Content-Type: application/json' -d '{"email":"junk"}'

# Cacheable image (CDN demo)
curl -sI http://localhost:4000/api/images/products/monaco-hairpin-fine-art-print.jpg | grep -i cache
```

## 4. Seed data

`npm run seed` (or first server start with an empty DB) creates:

- 6 categories (Helmets, Race-Worn, Scale Models, Car Parts, Prints & Art,
  Collectibles), 24 F1 memorabilia products (prices, sale prices, badges,
  ratings)
- 2 limited **drops** (one live, one upcoming) shown on `/drops` — kept out of the
  general catalogue; the live one is capped at 1 per customer
- 5 test gift cards + 5 test promo codes (see the tables above)
- 10 in-character product reviews across several products
- 4 "Paddock Notes" blog posts (cacheable editorial content)
- 1 admin + 4 customers (credentials above)
- 5 historical orders in various statuses, with payments — so order history,
  the admin dashboard and customer lifetime-spend are populated immediately

### Stock levels

Every catalogue product seeds at `MAX_STOCK` (100,000 — the ceiling the admin
product schema allows), so a demo can add to cart, check out and run the traffic
simulator indefinitely without anything selling out. The consequence is that the
"Only N left" scarcity badges and the admin dashboard's **Low stock** panel stay
empty until you edit a product's stock down by hand in `/admin/products`.

The two limited **drops** deliberately keep their small quantities (8 and 25,
with per-customer caps) — running out is the point of that demo.

Per-line cart quantity is capped at 100 (`MAX_LINE_QTY` in
`server/src/routes/cart.ts`, mirrored by the quantity stepper in the client).

### Resetting the demo data

Three ways, in order of convenience:

| Where | How |
| --- | --- |
| **Live site (no redeploy)** | Sign in as admin → **Dashboard** → **Reset demo data** → confirm. Calls `POST /api/admin/reseed`. |
| Any host, via API | `curl -X POST -H "Authorization: Bearer $TOKEN" https://<host>/api/admin/reseed` |
| Local checkout | `npm run seed` |

All three run the same `seedDatabase()` routine: every order, cart, review,
contact message and self-registered user is deleted, and the catalogue, demo
accounts, drops, gift cards and promo codes return to their starting values.
The seeded admin keeps user id 1, so an admin token stays valid across a reset.
`ADMIN_PASSWORD` is re-applied on every reseed; when it isn't set, a production
reset keeps the admin's current password rather than generating a new one.

Re-running the seed **resets everything** to this state — handy between demos.

## 5. Testing

All from the repo root. `npm test` needs no running server (in-memory DB); `npm run demo`
does — start one with `npm run dev` first.

```bash
npm test                  # server API tests (96) + client smoke tests (2)
npm run test --prefix server   # just the API tests (in-memory DB, no setup needed)
npm run demo              # live end-to-end script against a RUNNING server (npm run dev)
```

The demo script walks the entire customer journey (browse → register/login →
cart → order → declined card → successful payment → order history) plus admin
flows and authz boundaries, printing each request's status and request id. It
exits non-zero if anything responds unexpectedly — usable as a smoke gate.

### Launcher scripts (the easy way to run both)

Two wrappers sit in front of the simulator and the schema-abuse harness. They
default to the **live deployment**, preflight it, tee every run to a timestamped
log under `run-logs/` (gitignored), and expose presets instead of long flag
strings. Run with no arguments for an interactive menu:

```bash
./scripts/run-simulate.sh            # menu → pick a traffic preset
./scripts/run-schema-abuse.sh        # menu → pick a test preset
```

Or name a preset directly, with any extra harness flags appended — user flags are
placed ahead of the preset's, so `--duration 15` really does override the preset:

```bash
./scripts/run-simulate.sh attack                     # every abuse persona
./scripts/run-simulate.sh browse --users 12 --verbose
./scripts/run-schema-abuse.sh quick                  # one pass, ~258 cases
./scripts/run-schema-abuse.sh bulk                   # 20 passes
./scripts/run-schema-abuse.sh list                   # print cases, send nothing
./scripts/run-simulate.sh attack --dry-run           # show the command, run nothing
```

| `run-simulate.sh` preset | What it runs |
|---|---|
| `browse` | Shoppers + admin, 2 min — CDN caching, API discovery, clean baseline |
| `attack` | Every abuse persona at once, 3 min — the full security demo |
| `carding` | Payment + gift-card carding (CC-VAL / GC-VAL templated rules) |
| `velocity` | Search flood, order-ID enumeration, promo brute-force |
| `waf` | Review spam + contact-form injection (XSS / SQLi signals) |
| `bots` | Drop-sniping bot + scraper against the client challenge |
| `soak` | Low-rate 30-minute run for dashboards and cache-hit ratio |

| `run-schema-abuse.sh` preset | What it runs |
|---|---|
| `quick` | One pass over every case (~258 requests) |
| `bulk` | 20 passes — volume for dashboards and rate-based rules |
| `list` | Print every case and the rule it breaks; sends nothing |
| `schema` | Only schema-rule violations (enum, format, range, type, required) |
| `structural` | Only undocumented paths/methods, bad `Content-Type`, malformed bodies |
| `contract` | Every case except unparseable bodies — use when WAF JSON signals mask the validator |
| `strict` | Only unknown-property / unknown-parameter cases |

Shared options: `--base URL`, `--local` (shorthand for `http://localhost:4000`),
`--dry-run`, `--help`.

**What the wrappers handle for you:**

- **The admin password quoting trap.** `run-simulate.sh` prompts with `read -rs`
  and passes the password through the environment, so `!` never reaches the shell
  and cannot trigger history expansion. Set `ADMIN_PASSWORD` beforehand to skip
  the prompt; answer empty to run with `--no-admin`.
- **Stale spec detection.** `run-schema-abuse.sh` refuses to run silently if
  `server/src/openapi.ts` is newer than `server/openapi.json` — otherwise cases
  would be derived from an out-of-date contract that no longer matches the spec
  you uploaded to the enforcement product.
- **Edge detection.** If the target returns no `X-Served-By`, it warns that the
  traffic is not traversing Fastly, so the run can only report origin behaviour.
- **The JWT.** `run-schema-abuse.sh` offers to log in for you: it prompts for an
  email and password, posts them to `/api/auth/login`, and uses the returned
  token. The body is built with `node` rather than shell interpolation, so a
  password containing `"`, `$`, `\` or `!` reaches the API intact. Nothing is
  written to disk. It asks separately about the admin login, since on a hardened
  deploy the seeded demo password does not apply there. Resolution order is
  `--token`, `$PF_TOKEN`, `.pf-token` (gitignored), then the prompt — `--login`
  forces the prompt, `--no-login` skips it, and the token is masked in
  `--dry-run` output. Without a token roughly a third of the cases sit on
  authenticated endpoints and report as untested.
- **A one-line verdict** after each abuse run, so the headline survives scrollback.
- **Bot-gate detection.** If auth requests come back 403/406, `run-simulate.sh`
  explains that Bot Management is gating login — the simulator never solves the
  client challenge, so the authenticated surface goes unexercised and coverage
  looks artificially low. Allowlist the source IP for the demo window, or use
  `--local`, to exercise it.

### Traffic simulator (for API discovery / WAF / bot demos)

`npm run simulate` spins up **multiple concurrent virtual users** — shoppers plus
an admin — that run realistic, full-journey sessions against the live API:
browsing, search, filtered listings, product detail, image fetches, the full cart
lifecycle, registration/login, checkout, mock payments (including deliberate
declines), order history, newsletter signups, and the complete admin surface
(stats, product CRUD, order management with status changes, customer views).

It generates lifelike, varied traffic so that API-discovery, WAF, bot-management
and observability tooling can see every endpoint in use, then prints an
**endpoint coverage report** (request counts + status-code breakdown per route,
and which of the 44 documented endpoints were exercised). Shoppers also
occasionally exercise the password-reset flow, generating `X-Auth-Event:
password-reset-*` traffic for the Fastly NGWAF ATO templated rules.

Run from the repo root **with the API already running** (`npm run dev` in another terminal);
by default it targets `http://localhost:4000`.

```bash
npm run simulate                              # 3 shoppers + 1 admin, 60s
npm run simulate -- --users 8 --duration 300  # 8 shoppers, run 5 minutes
npm run simulate -- --loops 5                 # each user runs 5 sessions then stops
npm run simulate -- --no-admin --verbose      # shoppers only, log every request
API_URL=https://demo.example.com npm run simulate   # point at any deployment
ADMIN_PASSWORD='your-admin-pw' npm run simulate -- --base https://your-deploy   # hardened deploy
```

The admin persona defaults to the demo credentials; against a hardened deploy set
`ADMIN_EMAIL` / `ADMIN_PASSWORD` so it can authenticate (`demo.mjs` reads the same
vars). **Single-quote the password** — in bash/zsh, characters like `!` trigger
history expansion (even inside double quotes), and use the inline `VAR=… command`
form (no semicolon) so it's exported to the process.

| Flag | Default | Meaning |
|---|---|---|
| `--users N` | `3` | Concurrent shopper sessions |
| `--duration S` | `60` | Run for S seconds (ignored if `--loops` set) |
| `--loops N` | — | Each user runs N sessions, then exits |
| `--delay MIN-MAX` | `500-2000` | Think-time between actions, ms |
| `--base URL` | `$API_URL` or `localhost:4000` | API base URL |
| `--no-admin` | off | Skip the admin persona |
| `--no-scraper` | off | Skip the scraper/bot persona (honeypot + shadow surface) |
| `--carding` | off | Add a card-testing persona (payment carding / CC-VAL demo) |
| `--giftcarding` | off | Add a gift-card brute-force persona (GC-VAL demo) |
| `--promo` | off | Add a promo-code brute-force persona (promo-abuse demo) |
| `--reviews` | off | Add a review-spam / injection persona (WAF XSS/SQLi demo) |
| `--search` | off | Add a search-suggest flood persona (rate-limit / velocity demo) |
| `--enumerate` | off | Add an order-ID enumeration persona (tracking IDOR / 404-velocity demo) |
| `--contact` | off | Add a contact-form injection/spam persona (WAF injection demo) |
| `--drop` | off | Add a drop-sniping bot persona (bot-management demo) |
| `--verbose` | off | Log every request line |
| `--quiet` | off | Suppress the periodic status line |

The `--giftcarding` persona floods `POST /api/gift-cards/check` with rotating
`PF-GIFT-XXXX-XXXX` codes — almost all unknown (404 / `giftcard-check-failure`), the
odd seeded one hitting a real card (200 / `giftcard-check-success`).

The `--promo` persona floods `POST /api/checkout/promo` with rotating guessed codes —
almost all unknown (404 / `promo-failure`), the odd seeded one hitting a real code
(200 / `promo-success`) — the code-guessing pattern an edge velocity rule watches for.

The `--reviews` persona authenticates, then floods `POST /api/products/{slug}/reviews`
with a mix of XSS/SQLi payloads and spam copy in the free-text fields. The origin stores
them (React escapes on render, queries are parameterised — the app isn't vulnerable);
Fastly's WAF flags the injection strings and the posting velocity is the content-spam signal.

The `--search` persona floods `GET /api/search/suggest` (the header typeahead) with no
debounce — the opposite of a human who pauses between keystrokes — generating the request
velocity an edge rate-limit / anomalous-velocity rule is meant to catch on the store's
highest-volume endpoint.

The `--enumerate` persona walks `GET /api/track/{orderId}` with guessed `PF-XXXXXX` order
numbers — almost all unknown (404 / `track-miss`), the odd seeded hit (200 / `track-found`).
The endpoint exposes only status + destination city (no PII), so the 404-burst *pattern* is
the signal an edge rate-limit / block rule watches for.

The `--contact` persona floods `POST /api/contact` with XSS/SQLi payloads and spam in the
free-text fields. The origin stores them parameterised and never renders them as HTML (not
vulnerable); Fastly's WAF flags the injection strings and the volume is the form-spam signal.

The `--carding` persona authenticates, stands up one pending order, then floods
`POST /api/payments/{id}/confirm` with rotating card numbers — mostly declines and
invalid numbers, the odd success — generating the `X-Payment-Event` attempt/failure/
success mix Fastly NGWAF card-testing rules watch for.

The `--drop` persona camps the live limited drop and floods `POST /api/cart/{id}/items`
to grab units before real buyers. As a headless client it can't obtain a Fastly Bot
Management challenge token, so behind Fastly its add-to-cart POSTs are blocked at the
edge — the demo is watching the bot bounce off the challenge while a real buyer gets through.

Ctrl-C stops early and still prints the coverage report. **Heads-up:** the API does
no rate limiting of its own — that's handled at the edge by Fastly, so sustained
high-volume runs from one IP may be throttled or blocked there.

### API schema-enforcement harness (for API protection demos)

`npm run schema-abuse` fires requests that deliberately **violate the OpenAPI
contract**, to prove an edge API-schema-enforcement product actually catches them.
Upload `server/openapi.json` to the enforcement tool first, then run this against
the deployed edge.

Cases are generated two ways. The spec is **parsed at runtime** and every
operation mutated — required properties omitted, types swapped, enums broken,
`minimum`/`maximum` busted, `maxLength` overflowed, uuid/email formats corrupted,
unknown properties and query parameters injected — so it stays in sync whenever
`openapi.ts` changes (re-run `npm run spec` first). On top of that sit **curated
structural violations** a schema cannot describe: undocumented paths, undocumented
methods on documented paths, `Content-Type` mismatches, and malformed or oversized
bodies.

**Why a status code alone proves nothing:** the origin already validates
everything with Zod, so a violation that slips past the edge *still* comes back
4xx. Every response is therefore classified by **who answered it**. The origin
stamps `X-Request-Id`, and — because `cors()` runs before `express.json()` — also
`Access-Control-Expose-Headers`, which is what identifies origin responses to
malformed bodies that fail in the body parser before `requestId` ever runs. Fastly
synthetic responses carry neither.

| Verdict | Meaning |
|---|---|
| `edge-blocked` | Enforcement worked — the edge answered, origin never saw it |
| `edge-gated` | Blocked, but the **conforming** control request to that endpoint was blocked too → a blanket gate (bot management / ATO / WAF), inconclusive for schema rules |
| `origin-validation` | Edge **missed** it; Zod caught it at the origin |
| `origin-unrelated` | 401/404 — died on auth or a missing record, **never reached validation** (untested, not missed) |
| `origin-accepted` | 2xx — nothing caught it, and data may have been written |

Each run also sends a **conforming control request per operation**, so
over-blocking shows up as a false positive rather than passing for success.

```bash
npm run schema-abuse                        # one pass over every case
npm run schema-abuse -- --repeat 20         # bulk: 20 passes
npm run schema-abuse -- --list              # print the case list, send nothing
npm run schema-abuse -- --only enum,range   # just those violation classes
npm run schema-abuse -- --json out.json     # machine-readable results
npm run schema-abuse -- --base http://localhost:4000   # origin only (no edge)
```

| Flag | Default | Meaning |
|---|---|---|
| `--base URL` | `$API_URL` or the live site | Target base URL |
| `--spec PATH\|URL` | `server/openapi.json` | Spec to derive cases from |
| `--repeat N` | 1 | Run the whole case set N times (bulk) |
| `--concurrency N` | 4 | Requests in flight |
| `--delay MS` | 0 | Pause between requests per worker |
| `--only` / `--skip` | — | Filter by violation class |
| `--token JWT` | — | Customer JWT to use instead of logging in (`$PF_TOKEN`) |
| `--admin-token JWT` | — | Admin JWT (`$PF_ADMIN_TOKEN`) |
| `--login` | — | Prompt for credentials and fetch a token, even if one is available |
| `--no-login` | — | Never prompt; run unauthenticated |
| `--no-baseline` | off | Skip the conforming control requests |
| `--no-generated` / `--no-curated` | off | Use only curated / only spec-derived cases |
| `--list` | off | Print cases and exit |
| `--json PATH` | — | Write full per-request results as JSON |
| `--verbose` | off | Log every request |

**When the WAF answers first.** A WAF's generic parser signals — *"input is not
JSON at offset 0"*, *"malformed data"* — fire before any schema validator is
consulted, so those blocks prove the WAF works, not the contract. Two case
classes are unparseable by design and will always be claimed that way:
`malformed-body` and `oversized-body`. Skip them to isolate the contract:

```bash
./scripts/run-schema-abuse.sh contract        # or: --skip malformed-body,oversized-body
```

The report splits this out for you, reporting how many edge blocks *needed the
contract* versus how many a generic WAF would have caught anyway — so a run
cannot look like working schema enforcement when every block came from a parsing
signal.

Two related choices in the case design, for the same reason. The `content-type`
cases send a **valid JSON body** and lie only in the header, because the rule
under test is the declared media type, not whether the body parses. And
`application/xml` is deliberately not among the content types used: a WAF parses
that body as XML, fails, and raises a malformed-XML signal — blocking it for its
encoding rather than for violating the declared media type. `text/plain`,
`application/x-www-form-urlencoded` and `application/octet-stream` are not
special-cased by any parser, so a block on those is a real media-type verdict.

**Two more things that will otherwise mislead you:**

1. **The spec never sets `additionalProperties: false`** (it is absent from
   `openapi.ts` entirely), so unknown-property and unknown-parameter cases only
   fail in a validator's **strict mode**. They are scored separately and excluded
   from the headline figure — a pass there is a configuration choice, not a gap.
2. **This is a plain Node HTTP client, so it never solves the Fastly client
   challenge.** Where Bot Management gates `POST /api/auth/login`, every request
   there returns 406 including the conforming one — which is exactly why the
   control group exists, and why those results are reported as `edge-gated`. To
   test the authenticated surface, log in through the browser, copy the JWT from
   `localStorage`, and pass it with `--token`; otherwise those endpoints report as
   untested rather than being counted either way.

**Heads-up:** this runs the full surface including writes. If the edge misses a
write violation and the origin accepts it, the demo store gains junk rows —
`npm run seed` resets it locally, or **Reset demo data** on the admin dashboard
on a deployed instance.

### Password-reset success traffic (for the WAF dashboard)

`simulate.mjs` generates `password-reset-attempt` and `password-reset-failure`
signals, but not `password-reset-success` — that needs a valid token, which
normally only appears in the server logs. To generate successes in bulk without
reading logs, set **`RESET_TEST_DOMAIN`** on the server (e.g. `resettest.dev`).
`forgot-password` then returns the token in its JSON response **for that domain
only**; real accounts on any other domain never receive one, so it stays safe on a
public origin.

The flow is three plain JSON requests — trivial to replicate in any client:

| Step | Request | Signal |
|---|---|---|
| 1 | `POST /api/auth/register` `{name,email,password}` — email on the test domain | — |
| 2 | `POST /api/auth/forgot-password` `{email}` → response includes `resetToken` | `password-reset-attempt` |
| 3a | `POST /api/auth/reset-password` `{token,password}` (real token) | `password-reset-success` |
| 3b | `POST /api/auth/reset-password` `{token,password}` (bogus token) | `password-reset-failure` |

A ready-to-run, stdlib-only reference (no `pip install`) is included. Run it from the repo
root against a running server — `--base http://localhost:4000` for local (`npm run dev`
first), or a `--base https://…` deploy so the traffic traverses Fastly:

```bash
# from the repo root, with the target server running:
python3 scripts/reset_flood.py --base http://localhost:4000 --count 100 --fail-rate 0.2
python3 scripts/reset_flood.py --base https://parcferme.fastlylab.com --count 100 --fail-rate 0.2
```

Enable it on the server by setting `RESET_TEST_DOMAIN=resettest.dev` (in your root
`.env` for Docker Compose, or the shell for local dev), matching `--domain`.

## 6. Configuration

| Env var | Default | Purpose |
|---|---|---|
| `PORT` | `4000` | API port |
| `JWT_SECRET` | dev-only fallback | **Required in production** — a unique 32+ char secret (`openssl rand -hex 32`). The API refuses to boot in production if it's missing or a known repo default. |
| `ADMIN_PASSWORD` | — | Seeded admin password. In production, if unset, a random one is generated on the first seed and printed once to the boot log; a later demo reset keeps it. Dev/test use the demo password. |
| `DATABASE_PATH` | `server/data/store.db` | `:memory:` used by tests |
| `LOG_FILE` | `server/logs/api.log` | JSON request log |
| `LOG_MAX_BYTES` | `52428800` (50 MB) | Size at which the request log is rotated to `api.log.1` (one previous file is kept; minimum 1 MB) |
| `RESET_TEST_DOMAIN` | — | If set (e.g. `resettest.dev`), `forgot-password` returns the reset token in its response **for that domain only** — lets a test script complete resets without reading logs. Real accounts never leak a token. Leave unset in normal use. |

## 7. Docker (only after local verification)

Make sure the app works locally first (section 8 below). Compose **requires**
`JWT_SECRET` — create a root `.env` (Docker Compose auto-loads it; it's
gitignored) with a strong secret, then build:

```bash
# .env  (repo root, next to docker-compose.yml)
#   JWT_SECRET=<paste `openssl rand -hex 32`>
#   ADMIN_PASSWORD=<optional; if unset, a random one is generated + logged>

docker compose up --build
# → http://localhost:4000  (single container: API + built frontend)
```

`docker compose up` errors out if `JWT_SECRET` isn't set. After a deploy, the
site footer shows a `build <timestamp> UTC` stamp so you can confirm the new
image is live.

The container runs as the non-root `node` user and auto-seeds on first start,
persisting the database in the `store-data` named volume. If you ran an earlier
build that crash-looped on `unable to open database file`, delete the stale
root-owned volume first: `docker compose down -v && docker compose up --build`.

Reset to fresh demo data at any time with:

```bash
docker compose down -v && docker compose up
```

For a CDN/WAF demo, point your edge at `http://<host>:4000` — the SPA, the API
and the cacheable image endpoint are all served from that one origin.

## 8. Verification checklist (run before a demo)

1. `node -v` → must be ≥ 22.5.
2. `npm run setup && npm run seed` → ends with “✔ Seeded …” and the demo accounts.
3. `npm test` → 96 server tests + 2 client tests pass.
4. `npm run dev` → banner shows the API on :4000; open http://localhost:5173 —
   you should see the dark “OWN THE APEX” hero with animated speed streaks.
5. `npm run demo` (in a second terminal) → ends with
   “✔ All demo scenarios behaved as expected.”
6. In the browser: add a product to the garage → checkout as `ava@demo.dev` →
   pay with `4242 4242 4242 4242` → confirmation page shows a `PF-…` order.
7. Sign in as `admin@parcferme.dev` → dashboard shows revenue and your new order.
8. `tail -f server/logs/api.log` while clicking around → JSON log lines appear.

## 9. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `npm run seed` fails with `Cannot find module 'node:sqlite'` | Node is older than 22.5. Install Node 22+ (`brew install node` / nvm). |
| Frontend loads but products never appear; console shows proxy errors | API isn't running. Start `npm run dev:api`, check http://localhost:4000/api/health. |
| `EADDRINUSE: 4000` or `5173` | Another process owns the port: `lsof -i :4000` then kill it, or set `PORT=4001` (and update `client/vite.config.ts` proxy). |
| Payment always declines | You're using a decline test card. Use `4242 4242 4242 4242` with a **future** expiry. |
| “Cart not found” after restarting with a re-seed | The browser kept an old cart id. The app auto-recovers on next add-to-cart; or clear the site's localStorage. |
| Data looks messy after experimenting | `npm run seed` locally, or **Reset demo data** on the admin dashboard (`POST /api/admin/reseed`) on a deployed instance — no redeploy needed. |
| A product shows old/wrong artwork after re-running `fetch-images` | Images are served with a 1-day `immutable` cache. Hard-refresh (Cmd/Ctrl+Shift+R) or open a private window. |
| `npm run fetch-images` reports `429` and some images fall back to SVG | Wikimedia rate-limited you. The script backs off and is re-runnable — just run it again; already-downloaded files are skipped. |
| Docker build fails on `npm ci` | Stale lockfiles after editing package.json manually — run `npm install` in `server/` and `client/` locally and rebuild. |
| Docker container crash-loops with `unable to open database file` (`ERR_SQLITE_ERROR`) | The `store-data` volume was created root-owned by an earlier build, and the container runs as the non-root `node` user. Remove the stale volume and rebuild: `docker compose down -v && docker compose up --build`. |
| 401 on every authenticated call after server restart with a new `JWT_SECRET` | Old browser token was signed with the previous secret. Sign out and back in. |
| `docker compose up` errors with `JWT_SECRET` required, or the API refuses to boot in production | Set a strong `JWT_SECRET` (min 32 chars, not a repo default) — in a root `.env` or the shell (`JWT_SECRET=$(openssl rand -hex 32) docker compose up`). |
| Can't log in as admin with the password in `.env` | `ADMIN_PASSWORD` only applies on a **fresh** seed. An existing `store-data` volume keeps the old password — `docker compose down -v` to re-seed, or check the boot log for the generated password. |

## Security notes for the demo environment

- Mock payments only; card data is validated then discarded (brand + last4 kept).
- Passwords are scrypt-hashed on the thread pool, never the event loop (older bcrypt hashes still verify and are upgraded at the next login); JWTs are pinned to `HS256`, expire after 7 days,
  and in production require a unique `JWT_SECRET` (the app refuses to boot on a
  missing/known-default secret). The seeded admin password is `ADMIN_PASSWORD`
  or randomly generated in production — never a repo default.
- A sign-in token is checked against its account on every request, so it stops
  working when the account is deleted (including by **Reset demo data**), when
  the id is later given to someone else, and when the password is reset — a
  reset signs the account out everywhere. Seeded demo accounts stay signed in
  across a demo reset. Role and name are read from the account, not the token.
- All inputs are Zod-validated; all SQL is parameterised.
- There are **no intentional vulnerabilities**. If a demo needs exploitable
  endpoints (BOLA, injection, etc.), add them deliberately on a branch.
- The newsletter endpoint, auth endpoints and search are the intended
  bot/abuse demo surfaces; the image endpoint is the intended CDN surface.

## Fastly Bot Management (embedded client challenges)

The storefront integrates Fastly Bot Management **embedded client challenges** on
its critical actions (login, register, add-to-cart, cart, checkout, payment),
with a discreet **"Verified by Fastly Bot Management"** badge that fits the design
and a soft gate that disables the action until the device is verified.

It's **dormant until configured** — local dev, tests and CI are unaffected. Set
`VITE_FASTLY_CHALLENGE_FILE` to the challenge script filename you chose in Fastly
(the `/_fs-ch-1T1wmsGaOgGaSxcX/` prefix is universal and built in) to activate it.
Full setup, the list of edge paths to protect, and the fail-open/Docker build
details are in **[docs/FASTLY-BOT-MANAGEMENT.md](docs/FASTLY-BOT-MANAGEMENT.md)**.

## Running the demos

For a step-by-step playbook of every demo this store supports — CDN caching, API
discovery, the honeypot, bot challenges/ACSD, ATO signals, rate limiting, WAF and
logging — with exact commands and what to show on the Fastly side, see
**[docs/DEMO-PLAYBOOK.md](docs/DEMO-PLAYBOOK.md)**. The forward-looking feature
roadmap is in **[docs/DEMO-ENHANCEMENTS.md](docs/DEMO-ENHANCEMENTS.md)**.

## Attribution & license

- **Code** is released under the MIT License (see [`LICENSE`](LICENSE)).
- **Product photography** in `server/public/products/` is project-supplied; the
  category tiles and hero image are downloaded from
  [Wikimedia Commons](https://commons.wikimedia.org) by `npm run fetch-images`.
  Every Wikimedia file's source URL, author and license are recorded in
  `server/public/products/sources.json`; those images remain under their original
  licenses (various CC / public-domain terms) and are **not** covered by the MIT
  license above.
- **World Champion headshots** in `server/public/champions/` (shown on the
  Champions page) are downloaded from Wikimedia Commons by `npm run fetch-champions`,
  with per-file source, author and license recorded in
  `server/public/champions/sources.json` — the same original-license terms apply.
- "Parc Fermé" is a fictional brand; all products, prices and provenance are
  invented for demonstration purposes. The F1 History and Champions pages describe
  real drivers and events for editorial context.
