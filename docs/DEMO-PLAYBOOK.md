# Demo playbook — Parc Fermé × Fastly

How to actually *run* each demo this store supports: what it proves, the exact
commands/clicks, what to show on the Fastly side, and the talk track. **Part A** is
every demo, all built and runnable today. **Part B** is now just a roadmap-to-demo
mapping — every P1–P9 item has shipped and links to its Part A section (design detail
lives in [DEMO-ENHANCEMENTS.md](DEMO-ENHANCEMENTS.md)).

Companion docs: [README.md](../README.md) (setup, API, curl), [PROJECT-STATUS.md](PROJECT-STATUS.md)
(current state), [FASTLY-BOT-MANAGEMENT.md](FASTLY-BOT-MANAGEMENT.md) (challenge/ACSD config),
[OUTCOME-HEADERS.md](OUTCOME-HEADERS.md) (every use case's `X-<Domain>-Event` header → the
Fastly rule it feeds — the reference for writing WAF rules).

---

## The two demo engines

Almost every demo is driven by one of two things:

1. **The storefront** (`http://localhost:5173` in dev, or the live Fastly site) — a real
   browser, so it exercises client-side features: Bot Management challenges, ACSD, the
   honeypot link, CDN caching of pages/images.
2. **The traffic simulator** (`npm run simulate`) — a Node HTTP client that generates
   lifelike multi-user API traffic (shoppers + admin + scraper). It **never loads the
   frontend**, so it's your bot/attacker/volume generator for WAF, API-discovery and
   rate-limit demos. See the flag table in the [appendix](#appendix--cheat-sheet).

**Where to run:** local (`npm run dev`) proves the origin behaviour; a deploy **behind
your Fastly service** (point the edge at the origin on `:4000`) is what makes the Fastly
signals, rules and dashboards light up. The live reference deploy is
`https://parcferme.fastlylab.com`.

**Showing the Fastly side:** this repo's session has the **Fastly** and **Fastly NGWAF**
MCP servers connected, so during a demo you can either use the Fastly UI **or ask Claude**
to pull the data live, e.g. *"run `ngwaf_get_top_signals`"*, *"run
`api_security_list_discovered_apis`"*, *"summarise threat activity"*. Tool names are noted
per demo.

---

## Running the commands (read first)

Every command in this playbook follows the same conventions, so individual demos don't
repeat them:

- **Working directory:** run **all** commands from the **repo root**
  (`parc-ferme-shop/`) — `npm run …`, `node scripts/…` and `python3 scripts/…` all resolve
  from there. (The one exception, noted where it appears, is running a single server test
  with `cd server && npx vitest …`.)
- **One-time setup:** `npm run setup` then `npm run seed` (both from the repo root).
- **The API must be running first** for the simulator, `reset_flood.py` and every `curl`
  example — they hit a live server. Start it from the repo root with **`npm run dev`** (API
  on `:4000` + storefront on `:5173`) or **`npm run dev:api`** (API only). Leave it running
  in one terminal and run the demo commands in another.
- **Target host:** commands default to **`http://localhost:4000`**. To point at a deploy
  behind Fastly instead, set **`API_URL=https://…`** for `npm run simulate` / `npm run demo`,
  or pass **`--base https://…`** to `scripts/simulate.mjs` and `scripts/reset_flood.py`.
- **Python:** `reset_flood.py` needs Python 3 (standard library only — no `pip install`).

Prerequisites: **Node ≥ 22.5**. See [README.md](../README.md#quick-start-local-no-docker)
for full setup.

---


**Easiest path — the launcher scripts.** Two wrappers front the two engines, default
to the live deployment, preflight it, and log every run to `run-logs/`:

```bash
./scripts/run-simulate.sh          # menu: browse / attack / carding / velocity / waf / bots / soak
./scripts/run-schema-abuse.sh      # menu: quick / bulk / list / schema / structural / strict
```

Name a preset to skip the menu (`./scripts/run-simulate.sh attack`), append any
extra flags (they override the preset), or add `--dry-run` to see the command
without sending anything. `--help` on either lists every preset and option. They
also handle the admin-password quoting trap, stale-spec detection, the browser
JWT, and warn when the target is not behind Fastly. Full detail in
[README §5](../README.md).


## Quick reference

| # | Demo | Built? | Fastly product | One-liner |
|---|---|---|---|---|
| A1 | CDN caching & cache-hit ratio | ✅ | CDN / caching | Catalogue + images cacheable; per-user responses `private, no-store` |
| A2 | API Discovery | ✅ | API Discovery | Simulator exercises ~44 documented endpoints + undocumented shadow surface |
| A3 | Honeypot bot signal | ✅ | NGWAF / Bot | `/api/special-offers` — no human ever hits it; `X-Trap` header |
| A4 | Embedded client challenges | ✅ | Bot Management | Login/cart/checkout soft-gated behind a device challenge |
| A5 | Advanced Client-Side Detection | ✅ | Bot Management | Passive headless detection sets a cookie → WAF signals |
| A6 | Account-takeover (ATO) signals | ✅ | NGWAF (ATO templates) | `X-Auth-Event` header on every auth response |
| A7 | Password-reset success flood | ✅ | NGWAF (ATO) | `reset_flood.py` generates attempt/success/failure at volume |
| A8 | Rate limiting at the edge | ✅ | NGWAF / rate limiting | App has no limiter; flood the origin, let Fastly throttle |
| A9 | WAF injection & authz basics | ✅ | NGWAF / WAF | Injection payloads at search/inputs; 403 authz boundary |
| A10 | Logging & request tracing | ✅ | Observability / SIEM | JSON access log + `X-Request-Id` end to end |
| A11 | Payment carding (CC-VAL-*) | ✅ | NGWAF templates | `X-Payment-Event` header + `--carding` persona flood the confirm endpoint |
| A12 | Gift-card carding (GC-VAL-*) | ✅ | NGWAF templates | `X-Giftcard-Event` header + `--giftcarding` persona flood the balance check |
| A13 | Limited "drop" bot rush | ✅ | Bot Management | Challenge-gated add-to-cart on a limited drop + `--drop` sniping persona |
| A14 | Promo-code brute-forcing | ✅ | Rate limiting / velocity | `X-Promo-Event` header + `--promo` persona guess codes at the validation endpoint |
| A15 | Review spam / injection | ✅ | WAF (XSS/SQLi) + velocity | `X-Review-Event` header + `--reviews` persona post injection/spam to review free-text |
| A16 | Search-suggest flood | ✅ | Rate limiting / velocity | `GET /api/search/suggest` typeahead + `--search` persona floods the highest-volume endpoint |
| A17 | Order-ID enumeration | ✅ | Rate limiting / 404 velocity | `X-Track-Event` header + `--enumerate` persona walks guessed `PF-XXXXXX` IDs (no PII) |
| A18 | Contact-form injection | ✅ | WAF (XSS/SQLi) + spam velocity | `X-Contact-Event` header + `--contact` persona post injection/spam to the contact form |
| A19 | API schema enforcement | ✅ | API protection / schema validation | `npm run schema-abuse` fires spec-violating requests and scores who rejected them — edge vs origin |

---

# Part A — Ready to demo today

Each demo: **Demonstrates · Setup · Run · Show in Fastly · Expected / talk track.**

## A1 · CDN caching & cache-hit ratio

- **Demonstrates:** the CDN serving cacheable content from the edge, and the app correctly
  marking per-user/mutating responses uncacheable so no stale or cross-user data is served.
- **Setup:** deploy behind Fastly (caching only matters at the edge). Local, you can still
  show the response headers that drive it.
- **Run (show the headers):**
  ```bash
  # Cacheable: public catalogue + immutable images
  curl -sI http://localhost:4000/api/products | grep -i cache-control          # (none → cacheable)
  curl -sI http://localhost:4000/api/images/products/monza.svg | grep -i cache-control
  #   → public, max-age=86400, immutable
  # Not cacheable: anything per-user or mutating
  curl -sI http://localhost:4000/api/cart/<id> | grep -i cache-control         # → private, no-store
  ```
  Then browse the storefront and reload pages/images to build hit ratio.
- **Show in Fastly:** the cache-hit ratio on the dashboard, or ask Claude to run
  `fastly_get_cache_summary` / `fastly_get_realtime_stats`.
- **Talk track:** *"Product listings and images are cacheable and immutable — they scale at
  the edge. But carts, orders and anything authenticated send `private, no-store`, so the
  CDN never serves one shopper's cart to another. `private` is deliberate: Fastly's default
  VCL ignores a bare `no-store`, so `private` is what actually prevents the edge caching it."*

## A2 · API Discovery

- **Demonstrates:** Fastly learning the API surface from live traffic — and flagging
  **undocumented** endpoints that aren't in the OpenAPI spec.
- **Setup:** behind Fastly with API Discovery / API Security enabled.
- **Run:**
  ```bash
  # from the repo root, with the API running (npm run dev):
  npm run simulate -- --users 6 --duration 180
  ```
  The simulator drives ~44 documented endpoints (it prints a coverage report) **and** the
  scraper persona hits the undocumented shadow surface (`/api/v1/orders`,
  `/api/internal/metrics`, `/api/debug/config`).
- **Show in Fastly:** the discovered/inventoried API list, and specifically the *unknown*
  APIs. Ask Claude: *"run `api_security_list_discovered_apis`"* and *"run
  `api_security_find_unknown_apis`"* (also `list_inventoried_apis`, `get_enablement`).
- **Expected / talk track:** the three shadow routes appear as discovered-but-undocumented.
  *"Discovery didn't need our spec — it learned the surface from traffic, then flagged three
  endpoints that exist in production but nobody documented. That's exactly the forgotten
  `/v1/` alias and internal endpoints that leak in real breaches."* You can import
  `server/openapi.json` as the "known" spec to sharpen the known-vs-unknown contrast.

## A3 · Honeypot bot signal

- **Demonstrates:** a near-zero-false-positive bot signal. `/api/special-offers` has **no
  legitimate caller** — it's `Disallow`-ed in `robots.txt` and linked only from a
  visually-hidden footer element. Any hit is automation.
- **Setup:** behind Fastly with NGWAF.
- **Run:**
  ```bash
  # from the repo root, with the API running (npm run dev):
  npm run simulate            # the scraper persona reads robots.txt and walks the trap
  # or hit it directly:
  curl -sI http://localhost:4000/api/special-offers | grep -i x-trap   # → X-Trap: honeypot
  ```
- **Show in Fastly:** requests to `/api/special-offers` or responses carrying `X-Trap`.
  Ask Claude: *"run `ngwaf_get_top_paths`"* / *"run `ngwaf_list_requests` for
  `/api/special-offers`"* / *"run `get_suspicious_ips`"*.
- **Build the rule (live):** ask Claude to *"dry-run an NGWAF rule that flags requests to
  `/api/special-offers`"* (`ngwaf_dry_run_create_rule`), review, then
  `ngwaf_create_rule_after_approval`.
- **Talk track:** *"No tuning, no thresholds, no false positives — a human physically
  cannot reach this path. One hit = one bot. It's the cheapest high-confidence signal you
  can deploy, and it doubles as bait: bots that scrape `robots.txt` for hidden paths walk
  straight into it."*

## A4 · Bot Management — embedded client challenges

- **Demonstrates:** device verification gating the abuse-prone actions (login, register,
  add-to-cart, checkout, payment) with a visible **"Verified by Fastly Bot Management"**
  badge, enforced at the edge.
- **Setup:** build the client with the challenge filename and serve behind Fastly with
  embedded challenges enabled. See [FASTLY-BOT-MANAGEMENT.md](FASTLY-BOT-MANAGEMENT.md).
  ```bash
  echo 'VITE_FASTLY_CHALLENGE_FILE=challenge.js' > client/.env.local && npm run dev
  ```
- **Run:** in the browser, go to `/login` or a product page — the action button is
  soft-gated until the badge shows *Verified*. Configure the edge to require a valid
  challenge token on the matching POST paths (table in FASTLY-BOT-MANAGEMENT.md §Fastly-side
  setup) so the enforcement is real, not just UX.
- **Show:** the badge lifecycle (*Verifying… → Verified*), and at the edge, requests to a
  protected path **without** a token being rejected. Contrast: `npm run simulate` (no
  browser, no token) is exactly the traffic the edge should block on protected POSTs.
- **Kill switch (for the demo):** `?fastlychallenge=off` on any URL, or edge-inject
  `window.FASTLY_CHALLENGE_DISABLED=true` — turn it off live without a rebuild.
- **Talk track:** *"The storefront badge is UX; enforcement is at the edge via the challenge
  token. Even if someone re-enables the disabled button in devtools, the edge rejects the
  POST without a valid token — and headless traffic like our simulator never gets one."*

## A5 · Bot Management — Advanced Client-Side Detection (ACSD)

- **Demonstrates:** passive headless-browser detection with no user friction — a script
  runs on every page load and sets a `_fs_cd_cp_` cookie that populates WAF signals.
- **Setup:**
  ```bash
  echo 'VITE_FASTLY_ACSD_FILE=script.js' >> client/.env.local && npm run dev
  ```
  (built into `<head>`; behind Fastly with Bot Management.)
- **Run:** load the site in a normal browser, then in a headless one (or a headless-Chrome
  tool) and compare.
- **Show in Fastly:** the signals `SUSPECTED-BOT.HEADLESS`, `SUSPECTED-BAD-BOT.HEADLESS`,
  `CLIENTSIDE-COOKIE-VALID`. Ask Claude: *"run `ngwaf_get_top_signals`"*.
- **Talk track:** *"No badge, no challenge, zero friction for real users — the page just
  quietly tells the edge whether the client looks automated. Great first layer before you
  reach for an interactive challenge."*

## A6 · Account-takeover (ATO) signals via `X-Auth-Event`

- **Demonstrates:** the origin telling the edge the **outcome** of every auth attempt, so
  NGWAF's templated ATO rules (login/registration/reset) key off truth, not guesses.
- **Setup:** behind Fastly NGWAF with the ATO templated rules enabled.
- **Run:**
  ```bash
  # Credential-stuffing shape: many logins, mostly failures
  # from the repo root, with the API running (npm run dev):
  npm run simulate -- --users 8 --duration 120
  # or by hand — watch the header flip:
  curl -sI -X POST http://localhost:4000/api/auth/login \
    -H 'content-type: application/json' -d '{"email":"ava@demo.dev","password":"wrong"}' \
    | grep -i x-auth-event      # → login-failure
  ```
  The header values are `login-success|failure`, `register-success|failure`, and
  `password-reset-attempt|success|failure`.
- **Show in Fastly:** ATO signals (`LOGINATTEMPT`, `LOGINFAILURE`, `LOGINSUCCESS`, plus
  registration/reset equivalents). Ask Claude: *"run `ngwaf_get_top_signals`"* /
  *"summarise threat activity"* (`ngwaf_summarise_threat_activity`).
- **Talk track:** *"The edge can't always tell a successful login from a failed one — the
  origin can. One header per response maps 1:1 to a templated signal, so you get a clean
  failure-rate spike per source IP during credential stuffing, and a success spike is your
  ATO alarm."*

## A7 · Password-reset success flood

- **Demonstrates:** generating a realistic mix of reset **attempt / success / failure** at
  volume — including the hard-to-fake *success* signal — for the ATO dashboard.
- **Setup:** set `RESET_TEST_DOMAIN` on the server so `forgot-password` returns the token in
  its response **for that domain only** (safe on a public origin — real accounts never leak
  a token):
  ```bash
  RESET_TEST_DOMAIN=resettest.dev npm run dev:api
  ```
- **Run:**
  ```bash
  # from the repo root, with the API running (npm run dev):
  python3 scripts/reset_flood.py --base http://localhost:4000 \
      --domain resettest.dev --count 100 --fail-rate 0.25
  ```
- **Show in Fastly:** the reset-attempt/success/failure signals rising together; the
  success line is the one that matters for ATO. Ask Claude to summarise NGWAF events.
- **Talk track:** *"Attempts and failures are easy to simulate; a real reset **success**
  needs a valid single-use token, which normally only appears in server logs. The test
  domain hands it back so you can light up the whole funnel — and only for a throwaway
  domain, so it's safe to run against a live origin."*

## A8 · Rate limiting at the edge

- **Demonstrates:** the origin does **no** rate limiting on purpose — so you can show
  Fastly absorbing a flood and throttling it at the edge, keeping the origin clean.
- **Setup:** behind Fastly with a rate-limiting rule (e.g. on `/api/newsletter` or auth
  paths). The newsletter endpoint is a deliberate bot-attractive target.
- **Run:**
  ```bash
  # from the repo root, with the API running (npm run dev):
  npm run simulate -- --users 12 --duration 120 --delay 0-50    # high-volume, low think-time
  ```
- **Show in Fastly:** 429s / blocks at the edge and request-rate per source IP. Ask Claude:
  *"run `ngwaf_get_top_source_ips`"* / *"run `ddos_summarise_attack_activity`"* /
  *"run `fastly_get_realtime_stats`"*.
- **Talk track:** *"There's no app-side limiter to muddy the picture — the origin will
  happily serve everything. That makes it a clean canvas: every 429 you see is the edge
  doing its job, and the origin's request rate stays flat while the edge sheds the flood."*

## A9 · WAF injection & authorization basics

- **Demonstrates:** injection payloads hitting realistic inputs, plus a clean authz
  boundary and structured validation errors (no stack traces leaked).
- **Setup:** behind Fastly NGWAF with WAF signals on.
- **Run:**
  ```bash
  # Injection probes at the search input (also: reviews A15 + contact form A18)
  curl -s "http://localhost:4000/api/products?search=%27%20OR%201=1--"
  curl -s "http://localhost:4000/api/products?search=<script>alert(1)</script>"
  # Authorization boundary: customer token on an admin route → 403
  curl -sI http://localhost:4000/api/admin/stats -H "Authorization: Bearer <customer-jwt>"
  # Forged/none-alg tokens are rejected (see server tests) → 401
  ```
- **Show in Fastly:** SQLi/XSS WAF signals, and the request inspector for the payloads. Ask
  Claude: *"run `ngwaf_get_top_signals`"* / *"run `ngwaf_list_requests`"*.
- **Talk track:** *"The app validates and returns a structured 400 — no stack traces, no SQL
  errors leaked (queries are parameterised) — so the WAF is your outer layer catching the
  probe before it ever reaches origin logic. And the authz boundary is real: a customer
  token gets a 403 on admin routes, a forged token a 401."* (Product reviews — [A15](#a15--review-spam--injection-ugc--waf-xsssqli) —
  add a UGC injection sink; the contact form — [A18](#a18--contact-form-injection-ugc--waf-xsssqli) — adds another.)

## A10 · Logging, request tracing & SIEM feed

- **Demonstrates:** end-to-end traceability — every API request is a structured JSON log
  line, and `X-Request-Id` ties a browser response to that line (and propagates an
  edge-injected id).
- **Setup:** none (local is fine).
- **Run:**
  ```bash
  tail -f server/logs/api.log        # then click around the storefront or run the simulator
  curl -sI http://localhost:4000/api/health | grep -i x-request-id
  # Edge-injected id propagates; malformed ids are replaced (not echoed):
  curl -sI http://localhost:4000/api/health -H 'X-Request-Id: trace-abc123' | grep -i x-request-id
  ```
- **Show:** each log line has `ts, requestId, method, path, status, durationMs, ip, userId,
  role, authEvent, userAgent` — ready to ship to a SIEM. Correlate a Fastly log entry's
  request id with the origin line.
- **Talk track:** *"One id from edge to origin to log line. The access log already carries
  the auth outcome and role, so a SIEM can build the ATO / abuse view without parsing bodies
  — and a malformed inbound id is regenerated, so nobody can inject junk into your logs."*

## A11 · Payment carding (card-testing / CC-VAL-*)

- **Demonstrates:** card-testing detection — a stream of card validations from one source,
  mostly failing with the occasional success, which is the tell that stolen card numbers
  are being checked against your payment flow.
- **Setup:** behind Fastly NGWAF with the card-testing (CC-VAL) templated rules enabled.
- **Run:**
  ```bash
  # from the repo root, with the API running (npm run dev):
  npm run simulate -- --carding --duration 120
  # or watch the header flip by hand:
  curl -sI -X POST http://localhost:4000/api/payments/intent \
    -H "authorization: Bearer <jwt>" -H 'content-type: application/json' \
    -d '{"orderId":"PF-XXXXXX"}' | grep -i x-payment-event      # → payment-attempt
  #   confirm with 4000000000000002 → payment-failure ; with 4242… → payment-success
  ```
  The `--carding` persona stands up one pending order and floods
  `POST /api/payments/{id}/confirm` with rotating numbers — mostly the decline cards and
  random invalid numbers, the odd good card — so the order stays pending between failures
  exactly like real carding.
- **Show in Fastly:** CC-VAL signals (`CC-VAL-ATTEMPT`, `CC-VAL-FAILURE`, `CC-VAL-SUCCESS`)
  and the confirm-failure rate per source IP. Ask Claude: *"run `ngwaf_get_top_signals`"* /
  *"summarise threat activity"*.
- **Talk track:** *"The origin tells the edge the outcome of every card check — `payment-attempt`
  on intent, then success or failure on confirm. A carder generates a burst of failures from
  one IP with a rare success; that success is the alarm, because it means a live card was
  found. One header, 1:1 with the templated CC-VAL signals — same pattern as the auth ATO
  signals."* (Gift-card carding, roadmap B1/P2, adds the `GC-VAL-*` equivalent.)

## A12 · Gift-card carding (balance enumeration / GC-VAL-*)

- **Demonstrates:** gift-card balance enumeration — bots guessing card codes against a
  public balance-check endpoint, mostly failing with the occasional valid hit (a live card
  with money on it).
- **Setup:** behind Fastly NGWAF with the gift-card (GC-VAL) templated rules enabled.
- **Run:**
  ```bash
  # from the repo root, with the API running (npm run dev):
  npm run simulate -- --giftcarding --duration 120
  # or by hand:
  curl -sI -X POST http://localhost:4000/api/gift-cards/check \
    -H 'content-type: application/json' -d '{"code":"PF-GIFT-FULL-0250"}' | grep -i x-giftcard-event
  #   valid code → giftcard-check-success (200 + balance) ; unknown → giftcard-check-failure (404)
  ```
  There's also a real customer-facing page at **`/gift-cards`** (linked in the footer) — the
  authentic surface a human uses, and exactly what the persona floods.
- **Show in Fastly:** GC-VAL signals (`GC-VAL-ATTEMPT`, `GC-VAL-FAILURE`, `GC-VAL-SUCCESS`)
  and the check-failure rate per source IP. Ask Claude: *"run `ngwaf_get_top_signals`"*.
- **Talk track:** *"Same pattern as the auth and payment signals — the origin reports the
  outcome of every balance check, so the edge sees a wall of failures from one source with
  a rare success. That success is the money shot: a valid, funded card the attacker just
  found by guessing."*
- **Redemption:** a valid code can also be applied at checkout (mock) — the payment field
  subtracts the card's balance from the amount charged. It's an e-commerce nicety, not a
  security signal. Selling gift cards is also shipped — `POST /api/gift-cards/purchase`
  mints a new funded code (mock payment) from the "Buy a gift card" panel on `/gift-cards`.

## A13 · Limited "drop" (bot rush vs. the challenge)

- **Demonstrates:** the headline Bot Management story — a limited, timed release that bots
  camp and flood to snipe stock, while the Fastly challenge lets real buyers through and
  bounces the bots.
- **Setup:** behind Fastly with Bot Management + embedded challenges enabled, and the
  add-to-cart path (`POST /api/cart/*/items`) configured to require a challenge token (see
  [FASTLY-BOT-MANAGEMENT.md](FASTLY-BOT-MANAGEMENT.md)). Build the client with
  `VITE_FASTLY_CHALLENGE_FILE`.
- **Run:**
  ```bash
  # Point a browser at /drops — one drop is live, one counts down. Add-to-cart is gated
  # by the challenge badge. Then unleash the bot:
  # from the repo root, with the API running (npm run dev):
  npm run simulate -- --drop --duration 120
  ```
  The `--drop` persona (a headless HTTP client — no browser, no challenge token) camps the
  live drop and floods `POST /api/cart/{id}/items`. The store also enforces a per-customer
  limit at checkout and refuses add-to-cart on a not-yet-live drop.
- **Show in Fastly:** the bot's add-to-cart POSTs to the drop path blocked/challenged at the
  edge (no token), while the browser session (with a token) succeeds. Ask Claude:
  *"run `ngwaf_get_top_source_ips`"* / *"run `fastly_get_realtime_stats`"*.
- **Talk track:** *"The drop is the honeypot for scalping bots — limited stock, a countdown,
  real money. The bot floods add-to-cart the instant it goes live, but it's headless, so it
  never gets a challenge token and the edge drops every one of its POSTs. The human, who
  solved the challenge, walks through. Same endpoint, opposite outcome."*

## A14 · Promo-code brute-forcing (code guessing)

- **Demonstrates:** promo-code enumeration — bots guessing discount codes against a public
  validation endpoint, mostly failing with the occasional valid hit (a live code they can
  now spend).
- **Setup:** behind Fastly with a rate-limit / velocity rule on `X-Promo-Event: promo-failure`
  per source IP (custom signal — same shape as the templated card/gift-card rules).
- **Run:**
  ```bash
  # from the repo root, with the API running (npm run dev):
  npm run simulate -- --promo --duration 120
  # or by hand:
  curl -sI -X POST http://localhost:4000/api/checkout/promo \
    -H 'content-type: application/json' -d '{"code":"PITSTOP10"}' | grep -i x-promo-event
  #   valid code → promo-success (200 + terms) ; unknown → promo-failure (404) ; expired → 409
  ```
  The authentic surface is the **"apply promo code"** field at checkout — the endpoint a real
  shopper hits once, and exactly what the persona floods. Test codes: `PITSTOP10` (10% off),
  `DRS15` (15% off), `BOXBOX` ($20 off), `PODIUM25` (25% off orders over $200), `GRIDGONE`
  (expired → 409).
- **Show in Fastly:** the check-failure rate per source IP and a velocity rule tripping.
  Ask Claude: *"run `ngwaf_get_top_source_ips`"* / *"run `ngwaf_get_top_paths`"*.
- **Talk track:** *"A discount code is money. A shopper validates one code; a bot validates
  thousands. The origin tags every attempt with its outcome, so the edge sees a wall of
  `promo-failure` from one source — and the rare `promo-success` is a working code the
  attacker just discovered. Rate-limit the failures and the guessing game is over."*
- **Redemption:** a valid code is applied at checkout via `POST /api/payments/intent`
  (`promoCode`) — its discount comes off the amount charged, before any gift card. That's the
  e-commerce feature; the security signal is the guessing volume at the validation endpoint.

## A15 · Review spam / injection (UGC → WAF XSS/SQLi)

- **Demonstrates:** the review free-text fields as an injection sink — bots posting XSS/SQLi
  probes and content spam where a real customer would leave a review. The natural WAF target
  beyond the search box.
- **Setup:** behind Fastly with WAF (XSS/SQLi signals) on the request body of
  `POST /api/products/*/reviews`, plus an optional velocity rule on
  `X-Review-Event: review-success` per source (content-spam).
- **Run:**
  ```bash
  # from the repo root, with the API running (npm run dev):
  npm run simulate -- --reviews --duration 120
  # or by hand (needs a token):
  TOKEN=$(curl -s -X POST localhost:4000/api/auth/login -H 'content-type: application/json' \
    -d '{"email":"ava@demo.dev","password":"Customer123!"}' | jq -r .token)
  curl -si -X POST localhost:4000/api/products/monaco-hairpin-fine-art-print/reviews \
    -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
    -d '{"rating":1,"body":"<script>alert(1)</script> or 1=1--"}' | grep -i x-review-event
  ```
  The authentic surface is the **reviews section on any product page** — a star rating + a
  free-text form. The persona floods it with the `INJECTION_PAYLOADS` list.
- **Show in Fastly:** WAF blocking/flagging the injection strings, and the `review-*` posting
  rate per source IP. Ask Claude: *"run `ngwaf_get_top_signals`"* / *"run `ngwaf_list_events`"*.
- **Talk track:** *"Search is the obvious injection point, but user-generated content is the
  quiet one — every store with reviews has this surface. The origin stores whatever's posted
  and the frontend escapes it on render, so the app itself isn't vulnerable; the WAF is what
  catches the probe at the edge before it's ever stored. And the posting velocity flags the
  spam bot regardless of payload."*
- **Not vulnerable by design:** React escapes output (no `dangerouslySetInnerHTML`) and every
  query is parameterised — the stored `<script>` renders as inert text. The demo exercises the
  WAF without the store actually being exploitable.

## A16 · Search-suggest flood (request velocity / rate limiting)

- **Demonstrates:** the highest-volume endpoint under abuse — a typeahead that fires per
  keystroke is the natural place to show edge rate-limiting and anomalous request-velocity
  detection. A human debounces and pauses; a bot floods.
- **Setup:** behind Fastly with a rate-limit / velocity rule on `GET /api/search/suggest`
  per source IP. (Read-only + public, so it's also edge-cacheable — the rate limiter still
  counts requests at the edge regardless of cache.)
- **Run:**
  ```bash
  # from the repo root, with the API running (npm run dev):
  npm run simulate -- --search --duration 120
  # or by hand:
  curl -s "http://localhost:4000/api/search/suggest?q=hel" | jq '.suggestions[].name'
  #   < 2 chars → empty set; otherwise up to `limit` (default 6) category + product hits
  ```
  The authentic surface is the **header search box** — type and watch the debounced (~180 ms)
  dropdown. The `--search` persona skips the debounce and hammers the endpoint with random
  fragments (mostly cache misses that reach origin).
- **Show in Fastly:** requests/sec to `/api/search/suggest` and the rate-limit rule tripping
  for the flooding source. Ask Claude: *"run `ngwaf_get_top_paths`"* /
  *"run `fastly_get_realtime_stats`"*.
- **Talk track:** *"This one endpoint sees more traffic than the rest of the store combined —
  every keystroke. A real shopper generates a handful of debounced calls; the bot fires
  hundreds a second with no pauses. The edge doesn't need an origin verdict here — the volume
  itself is the signal, and the rate limiter caps it before it ever loads the origin."*

## A17 · Order-ID enumeration (IDOR / 404 velocity)

- **Demonstrates:** enumeration against a public, guessable-ID endpoint — the classic IDOR
  shape — done safely on a low-stakes surface. A bot walks `PF-XXXXXX` order numbers hunting
  for hits; the tell is a burst of 404s from one source.
- **Setup:** behind Fastly with a rate-limit / block rule on `GET /api/track/*` keyed on the
  404 (`X-Track-Event: track-miss`) rate per source IP.
- **Run:**
  ```bash
  # from the repo root, with the API running (npm run dev):
  npm run simulate -- --enumerate --duration 120
  # or by hand:
  curl -si http://localhost:4000/api/track/PF-1A7F2K | grep -i x-track-event   # track-found (200)
  curl -si http://localhost:4000/api/track/PF-ZZZZZZ | grep -i x-track-event   # track-miss  (404)
  ```
  The authentic surface is the public **`/track`** page (linked in the footer) — enter an
  order number, see status + destination city. The `--enumerate` persona floods it with
  guessed IDs.
- **Show in Fastly:** the 404 / `track-miss` rate per source and the rule tripping. Ask
  Claude: *"run `ngwaf_get_top_source_ips`"* / *"run `ngwaf_get_top_paths`"*.
- **Talk track:** *"Guessable IDs plus a public endpoint is the textbook IDOR setup. We lean
  into it on purpose — this endpoint returns only status and a destination city, never any
  personal data, so enumeration leaks nothing. What it does produce is an unmistakable
  pattern: hundreds of 404 misses from one client. The origin tags every lookup found/miss,
  and the edge rate-limits the miss velocity."*
- **No PII by design:** the response is status + city + placed date only. The demo is about
  the *pattern*, not a data leak.

## A18 · Contact-form injection (UGC → WAF XSS/SQLi)

- **Demonstrates:** a second free-text injection sink — the contact form — plus form spam.
  Every store has a contact form; it's a natural place for a WAF to catch XSS/SQLi probes.
- **Setup:** behind Fastly with WAF (XSS/SQLi) on the `POST /api/contact` request body, plus
  an optional velocity rule on `X-Contact-Event` per source (form spam).
- **Run:**
  ```bash
  # from the repo root, with the API running (npm run dev):
  npm run simulate -- --contact --duration 120
  # or by hand:
  curl -si -X POST localhost:4000/api/contact -H 'content-type: application/json' \
    -d '{"name":"x","email":"a@b.dev","message":"<script>alert(1)</script> or 1=1--"}' | grep -i x-contact-event
  ```
  The authentic surface is the **`/contact`** page (footer-linked). The `--contact` persona
  floods it with the `INJECTION_PAYLOADS` list in the name/subject/message fields.
- **Show in Fastly:** the WAF flagging injection strings in the body and the `contact-*`
  posting rate. Ask Claude: *"run `ngwaf_get_top_signals`"* / *"run `ngwaf_list_events`"*.
- **Talk track:** *"Same story as reviews, different door. The contact form is unauthenticated
  free text — irresistible to injection bots. The origin stores it parameterised and never
  renders it as HTML, so we're not exploitable; the WAF catches the probe at the edge and the
  volume flags the spam."*
- **Not vulnerable by design:** parameterised insert, no HTML rendering — the stored payload
  is inert.

---


## A19 · API schema enforcement (contract violations at the edge)

**Demonstrates** — that an API-protection product loaded with the OpenAPI spec
rejects requests that break the contract *before* they reach the origin, and does
not over-block conforming traffic.

**Setup** — upload `server/openapi.json` to the enforcement product. Note it
declares `servers: [{ url: "/" }]`; a relative server URL has no host, so a tool
ingesting the document as a file needs a `default_server` supplied at upload time
(or an absolute URL in the spec) — otherwise it rejects the upload outright.

**Run** (from the repo root, against the live edge):

```bash
npm run schema-abuse                       # one pass, ~258 cases
npm run schema-abuse -- --repeat 20        # bulk
npm run schema-abuse -- --json out.json    # machine-readable, for log correlation
```

Cases are half **spec-derived** (parsed at runtime: required properties omitted,
types swapped, enums broken, min/max busted, maxLength overflowed, uuid/email
formats corrupted) and half **curated structural** (undocumented paths,
undocumented methods, `Content-Type` mismatches, malformed and oversized bodies).
Run `npm run schema-abuse -- --list` to see every case and the exact rule it breaks.

**If the WAF answers first** — generic parser signals (*"input is not JSON at
offset 0"*, *"malformed data"*) fire before any schema validator runs, so those
blocks demonstrate the WAF rather than the contract. Run
`./scripts/run-schema-abuse.sh contract` to drop the deliberately-unparseable
cases; the report also splits edge blocks into those that *needed the contract*
and those a generic WAF would have caught anyway. A useful tell: if only
`application/xml` is blocked among the content-type cases while `text/plain` and
form-encoded pass, that is an XML-parser signal, not a media-type rule — a rule
derived from the spec would reject all of them equally.

**Show in Fastly** — the blocked requests in NGWAF events / API protection
signals, keyed to the request IDs in `out.json`.

**Expected / talk track** — the harness scores each response by *who answered it*,
because the origin validates with Zod too and a bare 4xx proves nothing:

- `edge-blocked` — enforcement worked, origin never saw the request.
- `edge-gated` — blocked, but the **conforming control request** to that endpoint
  was blocked too, so it is a blanket gate (bot management / ATO), not a schema
  rule. Reported separately rather than claimed as a win.
- `origin-validation` — the edge missed it and Zod caught it. This is the
  interesting failure: the origin was reached by a request that should not have
  been.
- `origin-unrelated` — 401/404, never reached validation. Untested, not missed.
- `origin-accepted` — nothing caught it.

Every operation also gets a **conforming control request**, so over-blocking
surfaces as a false positive instead of inflating the score.

Two caveats worth saying out loud during the demo. The spec never sets
`additionalProperties: false`, so unknown-property cases only fail in strict mode
and are scored apart. And the harness is a Node HTTP client that never solves the
client challenge, so where Bot Management gates `POST /api/auth/login` everything
there returns 406 — pass `--token <jwt>` from a browser session to reach the
authenticated surface.


---

# Part B — Roadmap demos

**🏁 The P1–P9 roadmap is complete — every demo now lives in Part A above.** The mapping from
each roadmap priority to its shipped demo:

| Roadmap | Shipped demo | Fastly control | Simulator persona |
|---|---|---|---|
| ~~P1 · Honeypot + shadow APIs~~ | ✅ [A2](#a2--api-discovery) / [A3](#a3--honeypot-bot-signal) | API Discovery + NGWAF | `Scraper` |
| ~~P2 · Gift cards~~ | ✅ [A12](#a12--gift-card-carding-balance-enumeration--gc-val-) (check + redemption + selling) | NGWAF templated `GC-VAL-*` + fraud | `GiftcardBruteforce` |
| ~~P3 · Payment carding~~ | ✅ [A11](#a11--payment-carding-card-testing--cc-val-) | NGWAF templated `CC-VAL-*` | `CardFlood` |
| ~~P4 · Limited drop~~ | ✅ [A13](#a13--limited-drop-bot-rush-vs-the-challenge) | Bot Management challenge | `DropBot` |
| ~~P5 · Promo codes~~ | ✅ [A14](#a14--promo-code-brute-forcing-code-guessing) | Rate limiting / velocity | `PromoBruteforce` |
| ~~P6 · Reviews (UGC)~~ | ✅ [A15](#a15--review-spam--injection-ugc--waf-xsssqli) | WAF injection + content-spam | `ReviewSpam` |
| ~~P7 · Search suggest~~ | ✅ [A16](#a16--search-suggest-flood-request-velocity--rate-limiting) | Rate limiting / velocity | `SearchFlood` |
| ~~P8 · Order tracking~~ | ✅ [A17](#a17--order-id-enumeration-idor--404-velocity) | Rate limiting / 404 velocity | `Enumerator` |
| ~~P9 · Contact form~~ | ✅ [A18](#a18--contact-form-injection-ugc--waf-xsssqli) | WAF injection + form-spam | `ContactSpam` |

**Optional follow-ups** (see [DEMO-ENHANCEMENTS.md](DEMO-ENHANCEMENTS.md)): gift-card
*selling* is now shipped (see [A12](#a12--gift-card-carding-balance-enumeration--gc-val-));
the authenticity polish (blog, race-calendar banner, etc.) remains.

---

# Appendix — cheat sheet

**Credentials (dev/test only):** admin `admin@parcferme.dev` / `Admin123!` · customers
`ava|noah|imani|lucas@demo.dev` / `Customer123!`. **Cards:** `4242…4242` ok ·
`4000…0002` declined · `4000…9995` insufficient funds. *(None work in production — the
admin password comes from `ADMIN_PASSWORD` or is random-generated on first seed.)*

**Simulator flags** (`npm run simulate -- <flags>`):

| Flag | Default | Purpose |
|---|---|---|
| `--users N` | 3 | Concurrent shopper sessions |
| `--duration S` | 60 | Run seconds (ignored if `--loops`) |
| `--loops N` | — | N sessions per user, then exit |
| `--delay MIN-MAX` | 500-2000 | Think-time ms (use `0-50` for floods) |
| `--base URL` | `$API_URL` or localhost:4000 | Target (point at the Fastly host for a live demo) |
| `--no-admin` | off | Skip the admin persona |
| `--no-scraper` | off | Skip the scraper/honeypot persona |
| `--carding` | off | Add the card-testing persona (A11 / CC-VAL demo) |
| `--giftcarding` | off | Add the gift-card brute-force persona (A12 / GC-VAL demo) |
| `--drop` | off | Add the drop-sniping bot persona (A13 / Bot Management demo) |
| `--promo` | off | Add the promo-code brute-force persona (A14 / promo-abuse demo) |
| `--reviews` | off | Add the review-spam / injection persona (A15 / WAF XSS-SQLi demo) |
| `--search` | off | Add the search-suggest flood persona (A16 / rate-limit / velocity demo) |
| `--enumerate` | off | Add the order-ID enumeration persona (A17 / IDOR / 404-velocity demo) |
| `--contact` | off | Add the contact-form injection/spam persona (A18 / WAF injection demo) |
| `--verbose` / `--quiet` | off | Per-request lines / suppress status line |

**Key env vars:** `RESET_TEST_DOMAIN` (A7), `VITE_FASTLY_CHALLENGE_FILE` (A4),
`VITE_FASTLY_ACSD_FILE` (A5), `VITE_FASTLY_CHALLENGE_DISABLED` (kill switch). Full table in
[README §6](../README.md) and [FASTLY-BOT-MANAGEMENT.md](FASTLY-BOT-MANAGEMENT.md).

**Point the simulator/scripts at the live edge:** add `--base https://parcferme.fastlylab.com`
(simulator) or `--base https://…` (`reset_flood.py`) so the traffic traverses Fastly.

**Reset to clean demo data:** `npm run seed` (local) or `docker compose down -v && docker
compose up` (container).

**Fastly MCP tools to reach for during a demo** (ask Claude to run them): API discovery —
`api_security_list_discovered_apis`, `api_security_find_unknown_apis`; NGWAF —
`ngwaf_get_top_signals`, `ngwaf_get_top_paths`, `ngwaf_get_top_source_ips`,
`ngwaf_list_requests`, `ngwaf_summarise_threat_activity`, `ngwaf_dry_run_create_rule` →
`ngwaf_create_rule_after_approval`; caching/traffic — `fastly_get_cache_summary`,
`fastly_get_realtime_stats`; DDoS — `ddos_summarise_attack_activity`.
