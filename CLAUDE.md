# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

**Parc Fermé** — an API-first demo ecommerce store (fictional Formula 1 memorabilia)
built for security demonstrations (CDN, WAF, bot management, API discovery, rate
limiting, logging). npm-workspaces-style monorepo: `server/` (Express API) + `client/`
(React SPA), with shared scripts in `scripts/`. Deployed as a single Docker container
(API serves the built client). See `docs/PROJECT-STATUS.md` for current state and open
issues, `README.md` for the full guide.

**Resuming in a fresh session?** This file auto-loads, so you already have the
architecture and conventions. For *where we left off*: read `docs/DEMO-ENHANCEMENTS.md`
for roadmap status (what's shipped ✅ / what's next) and skim `git log`;
`docs/PROJECT-STATUS.md` is the fuller snapshot. The security-demo features and how to
run each are in `docs/DEMO-PLAYBOOK.md`, and every abuse endpoint's outcome header is in
`docs/OUTCOME-HEADERS.md`.

## Commands

Run from the repo root unless noted. Each app is its own npm package; root scripts fan
out with `--prefix`.

```bash
npm run setup            # install root + server + client deps
npm run seed             # seed SQLite demo data (required before first run)
npm run dev              # API :4000 + Vite client :5173 (concurrently)
npm run dev:api          # API only       npm run dev:web   # client only
npm test                 # server (vitest+supertest) + client tests
npm run typecheck        # tsc on both
npm run build            # build the client (client/dist)
npm run demo             # end-to-end API smoke test against a RUNNING server
npm run simulate         # multi-user traffic generator (API-discovery/WAF demos)
npm run spec             # regenerate static server/openapi.json + .yaml from openapi.ts
npm run fetch-images     # one-time: download F1 photos (Wikimedia); SVG fallback otherwise
docker compose up --build  # single container on :4000 (needs --build; see Docker notes)
```

Run a **single server test**: `cd server && npx vitest run -t "substring of test name"`
(or pass a file path). The server suite uses an **in-memory DB** (`DATABASE_PATH=:memory:`,
set in `test/api.test.ts`) and needs no running server. `npm run demo`/`npm run simulate`
do require a running server (`API_URL` env overrides the base URL).

## Hard requirements / environment

- **Node ≥ 22.5** — the DB layer uses the built-in `node:sqlite` module (see below).
- SQLite DB and request log are created at runtime under `server/data/` and `server/logs/`
  (gitignored). `npm run seed` resets to pristine demo data.
- Demo accounts (**dev/test only**): admin `admin@parcferme.dev` / `Admin123!`, customer
  `ava@demo.dev` / `Customer123!`. Test cards: `4242…4242` succeeds, `4000…0002` declines,
  `4000…9995` insufficient funds. Test gift cards (last 4 = balance): `PF-GIFT-FULL-0250`
  ($250), `PF-GIFT-GOLD-0100` ($100), `PF-GIFT-MINI-0025` ($25), `PF-GIFT-ZERO-0000`
  (out of credit — checks at $0 but rejected at checkout with `GIFT_CARD_EMPTY`),
  `PF-GIFT-VOID-0000` (denied/409); other `PF-GIFT-…` → 404. Test promo codes:
  `PITSTOP10` (10% off), `DRS15` (15% off), `BOXBOX` ($20 off), `PODIUM25` (25% off
  orders over $200), `GRIDGONE` (expired/409); other codes → 404.
- **Production secrets**: `JWT_SECRET` is **required** in production (`NODE_ENV=production`) —
  the app refuses to boot without a unique 32+ char value (repo defaults are blocklisted), and
  JWTs are pinned to `HS256`. The seeded admin password comes from `ADMIN_PASSWORD`, or is
  randomly generated and logged once on the first seed; without `ADMIN_PASSWORD`, a demo reset
  keeps the admin's current password (`adminPasswordHash` in `seed.ts`). `Admin123!`/`Customer123!` never apply in production.

## Architecture (the big picture)

**Server (`server/src/`)** — Express 4 + TypeScript, run directly with **tsx** (no build
step). Request pipeline in `app.ts`: `requestId` (adds `X-Request-Id` + security headers)
→ `requestLogger` (JSON line per `/api` request to console + `logs/api.log`) → `attachUser`
(checks the JWT against its account) → `cors` → `express.json` → `apiCacheControl`
(no-store on per-user/mutating responses) → routers → `apiNotFound` → static
client (`client/dist` if present) → `errorHandler`. All errors flow through `ApiError`
(`errors.ts`) into one envelope: `{ error: { code, message, details?, requestId } }`.
The body parser sits **after** the id and the logger on purpose: a body it rejects still
gets a request id and a log line. `errorHandler` answers any error carrying a 4xx status
(oversized body → 413, unknown `Content-Encoding` → 415, malformed `%`-escape → 400) with
that status and no stack trace; only genuine faults are 500.

- **`db.ts`** wraps `node:sqlite`'s `DatabaseSync` in a thin `Db` class with a
  better-sqlite3-style `.prepare()/.transaction()` API and runs the schema migration on
  import. Rows are typed at call sites (statements return loose types). Money is stored as
  integer cents everywhere.
- **Sessions are checked against the database.** A JWT carries the account's
  `users.token_version` (`ver` claim); `attachUser` accepts it only if the row still exists
  with the same email and version, and takes name/role from the row. Seeded accounts are
  version 0 and keep their version across a reseed (`seedDatabase` reads it before the
  wipe); registrations start at a random version, because a reseed restarts user ids; a
  password reset adds 1. Change `token_version` to sign an account out — never trust a
  token's claims on their own.
- **Request log** (`requestLog.ts`): every `/api` request, one console line + one JSON line
  in `logs/api.log`, rotated to `api.log.1` at `LOG_MAX_BYTES` (50 MB). The logger tests
  `req.originalUrl`, not `req.path` — inside a mounted router `req.path` has no `/api`
  prefix, which once meant only failed requests were logged. File logging is off for the
  in-memory test DB.
- **`middleware.ts`** owns auth (`signToken`/`requireAuth`/`requireAdmin`), Zod validation
  (`parse(schema, data)` throws `ApiError` 400 with field details), cache-control, the
  logger, and `asyncHandler` (Express 4 does not forward async rejections — async routes
  must be wrapped; the password-hashing auth routes and payment-confirm are async). There is
  **no app-level rate limiting**
  — that is handled at the Fastly edge.
- **`password.ts`** hashes with scrypt (`node:crypto`, runs on the libuv thread pool, at most
  `PASSWORD_HASH_CONCURRENCY` = 2 at once so file serving keeps its threads). Never hash on
  the event loop — bcryptjs did, and a login flood stalled every other request. Old bcrypt
  hashes still verify and are rewritten as scrypt on the next successful login.
- **Unbounded lists stall the origin**: the DB is synchronous and the seeded demo accounts
  are shared by every traffic generator, so their data grows without limit between resets.
  `GET /api/orders` is paginated (`page`, `pageSize` ≤ 50) and loads items/payments for the
  whole page via `mapOrdersWithDetails`; keep new per-user lists bounded the same way.
- **Routes** (`routes/`): `auth` (register/login/me + password reset via
  `forgot-password`/`reset-password`; single-use hashed tokens in
  `password_reset_tokens`, 30-min expiry, no email — the link is logged, or
  returned in the `forgot-password` response for `RESET_TEST_DOMAIN` emails so
  bulk test scripts can generate success signals. Every auth
  response sets an **`X-Auth-Event`** header — `login|register|password-reset` ×
  `attempt|success|failure` — for Fastly NGWAF ATO templated rules), `catalog` (products/categories/search/filter/sort/
  paginate; plus `GET /api/search/suggest` — lightweight typeahead, the highest-volume
  endpoint, for edge rate-limit / velocity demos (no event header — the signal is volume);
  plus `GET /api/drops` — limited drops via the `drop_at`/`drop_per_customer`
  product columns, kept **out** of the general catalogue; not-live drops reject at
  add-to-cart and order, with a per-customer limit enforced at checkout), `posts`
  (`GET /api/posts` + `GET /api/posts/:slug` — the "Paddock Notes" blog; pure public,
  cacheable editorial content — no security signal, good for the CDN cache-hit story), `reviews`
  (`GET /api/products/:slug/reviews` public list + summary; `POST` (auth) — UGC free-text,
  a realistic WAF XSS/SQLi + content-spam target; sets **`X-Review-Event`**
  `review-success|failure`. Auth is checked **inside** the handler, not via `requireAuth`
  middleware, so even the 401 carries the failure header. Output is escaped by React — no
  `dangerouslySetInnerHTML` — so stored injection payloads render inert), `tracking`
  (`GET /api/track/:orderId` — **public**, no auth; a low-stakes enumeration/IDOR target
  with guessable `PF-XXXXXX` ids; returns status + destination city + placed date only,
  **never PII**; sets **`X-Track-Event`** `track-found|track-miss` for Fastly 404-velocity
  rules), `images` (serves real photos from `server/public/products/` — `.jpg/.jpeg/.png/.webp`, whichever exists per seed — falls back to a
  deterministic generated SVG; also `/api/images/champions/<slug>.jpg` World Champion
  headshots from `server/public/champions/` (fetched by `npm run fetch-champions`,
  attribution in its `sources.json`) with an `<slug>.svg` initials-avatar fallback,
  used by the client's Champions page at `/champions` (`client/src/data/champions.ts` holds the 35
  champion bios); all `Cache-Control: max-age=86400, immutable`), `cart`
  (add-to-cart sets **`X-Cart-Event`** `add-success|failure`), `orders` (orders + mock
  payments: Luhn check, derive brand/last4, **discard card**, decrement stock, clear cart;
  order creation sets **`X-Order-Event`** `order-created|order-failed`, and every payment
  response sets **`X-Payment-Event`** — `payment-attempt` on intent,
  `payment-success|failure` on confirm — for Fastly NGWAF card-testing CC-VAL rules),
  `admin` (stats, product CRUD with soft-delete, order management, customers, plus
  `POST /api/admin/reseed` — runs `seedDatabase()` in place so a deployed demo can be reset
  from the admin dashboard's **Reset demo data** button without a redeploy), `misc`
  (health, newsletter — sets **`X-Newsletter-Event`** `subscribe-success|failure`; contact
  form `POST /api/contact` — free-text WAF injection sink, stored parameterised + never
  rendered as HTML, sets **`X-Contact-Event`** `contact-success|failure`),
  `giftcards`
  (`POST /api/gift-cards/check` balance lookup — carding target; sets an
  **`X-Giftcard-Event`** `giftcard-check-success|failure` header for Fastly NGWAF
  GC-VAL rules; a valid code is also applyable at checkout — `payments/intent` takes an
  optional `giftCardCode` and subtracts the balance from the charge, no decrement/ledger.
  `POST /api/gift-cards/purchase` (auth) sells gift cards — mock card payment mints a new
  funded `PF-GIFT-XXXX-XXXX` code; sets `X-Giftcard-Event` `giftcard-purchase-success|failure`
  (buying gift cards with stolen cards is a fraud pattern)), `checkout`
  (`POST /api/checkout/promo` promo-code validation — code-brute-forcing target; sets an
  **`X-Promo-Event`** `promo-success|promo-failure` header for Fastly velocity rules; a
  valid code is applyable at checkout — `payments/intent` takes an optional `promoCode`
  and subtracts its discount from the charge before any gift card, no ledger; the discount
  helper `promoDiscountCents` + `PROMO_CODE_REGEX` live in `checkout.ts`), `shadow` (honeypot +
  undocumented surface — see below). `helpers.ts` has `mapProduct`,
  `imageUrl` (resolves `<seed>` to the on-disk photo `.jpg/.jpeg/.png/.webp`, else generated svg), `PRODUCT_SELECT`, id/slug helpers.
- **Outcome headers** — every abuse-prone use case sets one `X-<Domain>-Event` response
  header (auth/payment/giftcard/promo/review/track/contact/order/cart/newsletter) so Fastly rules key off the origin's
  verdict. Convention: `<domain>-success` before the success response, `<domain>-failure`
  in a `catch` before rethrow; document in `openapi.ts` + `npm run spec` + add a row to
  `docs/OUTCOME-HEADERS.md` (the full reference).
- **`shadow.ts`** (`GET /api/special-offers` honeypot + `/api/v1/orders`,
  `/api/internal/metrics`, `/api/debug/config`) is **intentionally excluded from
  `openapi.ts`** and the README endpoint table — that is what makes Fastly API
  Discovery flag them and the honeypot a clean bot signal. **Do not add these to the
  spec.** The honeypot sets `X-Trap: honeypot`; the simulator's `scraper` persona
  exercises them (see `SHADOW` list, tracked separately from `CANONICAL`).
- **`openapi.ts`** is the hand-maintained OpenAPI 3.0.3 spec (source of truth), served at
  `/api/docs` (Swagger UI) and `/api/openapi.json`; `spec-cli.ts` exports it to static
  `server/openapi.json`/`.yaml` (run `npm run spec` after editing). Covers every route
  **except** the deliberately-undocumented `shadow.ts` surface above.
- **`seed.ts`** holds the entire demo catalogue/users/orders and the `DEMO_ACCOUNTS`.
  Catalogue products seed at `MAX_STOCK` (100,000, the admin schema ceiling) so demos never
  sell out — which also means the "Only N left" badges and the admin Low-stock panel stay
  empty. The two limited **drops** keep their small quantities on purpose. Per-line cart qty
  is capped at `MAX_LINE_QTY` (100) in `routes/cart.ts`, mirrored by the client QtyStepper.
  `index.ts` auto-seeds on first run when the products table is empty.

**Client (`client/src/`)** — React 18 + Vite + TS + Tailwind v4. `lib/api.ts` is the
single fetch wrapper (injects JWT from `lib/storage.ts`, throws typed `ApiError`).
State lives in React contexts: `AuthContext`, `CartContext` (anonymous cart id in
storage), `ToastContext`, `FastlyChallengeContext`. `App.tsx` wraps everything in an
`ErrorBoundary`. Pages under `pages/` (+ `pages/admin/`); the interactive hero effects
are in `components/fx.tsx`. The Vite dev server proxies `/api` → `:4000`.

## Fastly Bot Management (active feature — read `docs/FASTLY-BOT-MANAGEMENT.md`)

Embedded client-challenge integration gating critical actions (login, register,
add-to-cart, cart, checkout, payment) with a discreet "Verified by Fastly Bot
Management" badge. Key facts that bite if missed:

- **Build-time config (Vite `VITE_*`, baked in — rebuild to change):**
  `VITE_FASTLY_CHALLENGE_FILE` is normally all you set (just the **filename**; the prefix
  `/_fs-ch-1T1wmsGaOgGaSxcX/` is universal across all Fastly customers and is built into
  `lib/fastlyChallenge.ts`). Dormant when unset. `resolveChallengePath()` always returns a
  root-absolute URL (never page-relative).
- **The challenge DOM node is created imperatively and appended to `<body>`, outside
  React's tree** (`FastlyChallengeContext`). This is deliberate — the Fastly script mutates/
  replaces that node, and rendering it via JSX crashed React and blanked the SPA on Firefox.
  Do not move it back into the React tree.
- **Kill switch** (any one disables it fully): `window.FASTLY_CHALLENGE_DISABLED = true`
  (runtime/global, edge-injectable), `VITE_FASTLY_CHALLENGE_DISABLED=true` (build-time),
  or `?fastlychallenge=off` URL param (per-browser, persisted).
- The traffic simulator (`scripts/simulate.mjs`) is a Node HTTP client and **never loads
  the frontend**, so none of the above affects it.

## Gotchas

- **`node:sqlite`, not better-sqlite3** — better-sqlite3 has no prebuilds for the target
  Node and source-builds fail; the built-in module needs Node ≥ 22.5. Consequently **vitest
  must stay ≥ 3** (v2's bundled Vite can't resolve the `node:sqlite` import).
- **`tsx` is a runtime dependency** (in `server` `dependencies`, not dev) — the Docker
  image runs `npm ci --omit=dev` then `npx tsx src/index.ts`.
- **Docker**: container runs as non-root `node`; the Dockerfile `mkdir`+`chown`s
  `server/data` and `server/logs` so the named volume is writable. A stale root-owned
  volume from an older build must be removed with `docker compose down -v`. `VITE_*`
  challenge config is passed via build-args (or `client/.env`, copied into the build) — it
  is baked at build time, so changing it needs `--build`.
- Commit messages in this repo end with a `Co-Authored-By: Claude …` trailer; pushes go to
  `origin/main` (https://github.com/purpleax/parc-ferme-shop).
- Images under `server/public/products/`: all 26 product photos are project-supplied
  renders; the category tiles + hero image are third-party Wikimedia Commons (various
  licenses — `sources.json` lists them); code is MIT. `fetch-images` skips any seed that already has a photo
  in any format, so it won't shadow a supplied `.png` with a downloaded `.jpg`. The champion
  headshots under `server/public/champions/` are all Wikimedia Commons (each driver's
  Wikipedia lead image; that folder's `sources.json` lists license/artist per file) and
  `fetch-champions` follows the same skip-if-present rule.
- **Adding / changing a product photo (the agreed workflow):** images are baked into the
  repo (committed → persist across redeploys), not uploaded at runtime. A product's photo is
  resolved from its `image_seed` (= `slugify(name)`): `imageUrl()` serves
  `server/public/products/<seed>.<ext>` for `.jpg/.jpeg/.png/.webp`, else the generated SVG.
  To set one, the **user drops the image in a folder outside the repo, named by the product's
  SKU** (e.g. `PF-HE-001.png`; any of the four formats) and gives the folder path. Then:
  look the SKU up in `server/src/seed.ts` → take the product `name` → `slugify(name)` → copy
  the file to `server/public/products/<slug>.<ext>`; verify it's a valid image; commit + push.
  It goes live on the next redeploy (`docker compose down -v && up --build`). For a brand-new
  product, also add it to the `products` array in `seed.ts`.
- **Adding / changing a driver headshot (the agreed workflow):** same drop-in pattern as
  product photos, keyed by driver instead of SKU. The user drops images in a folder named
  **`firstname-lastname.<ext>`** (e.g. `lando-norris.png`; `.jpg/.jpeg/.png/.webp`) and gives
  the folder path. Match each file to the champion `slug` in `client/src/data/champions.ts`
  (usually identical; watch the multi-part names — `juan-manuel-fangio`, `giuseppe-farina`
  not `nino-farina`) → copy to `server/public/champions/<slug>.<ext>`; verify it's a valid
  image; **delete the replaced Wikimedia `.jpg`** (jpg outranks the other formats in the
  resolver) and remove that slug's entry from `server/public/champions/sources.json`;
  commit + push. The client always requests `<slug>.jpg` — a resolver route in
  `routes/images.ts` serves whichever extension exists, so no client change is needed.
  `fetch-champions` skips any driver with a photo in any format, so re-runs never clobber
  supplied images. No reseed needed — a plain rebuild redeploy suffices.
