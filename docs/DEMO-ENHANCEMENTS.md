# Demo enhancements — roadmap

Prioritised backlog of features that make Parc Fermé feel like a real store **and**
give Fastly WAF / Bot Management / API Discovery something concrete to catch.

**Status: the original P1–P9 roadmap, the gift-card *selling* follow-up, and all the
authenticity polish are shipped** (details below). The active item is now the
**Admin product image upload** feature — see the next section.

Realism bar for all targets: **realistic but clearly fictional** — plausible endpoints
and in-character copy, obviously fake F1 memorabilia, nothing that reads as a real
gift-card or phishing kit.

---

## ⏭️ NEXT UP — Admin product image upload (planned, not started)

**Goal:** let an admin upload a real photo for a product from the **Admin → Products**
page (create/edit), replacing the generated SVG placeholder. Bonus: file upload is a rich
security surface, so this also becomes a WAF/upload-abuse demo.

### Key constraint discovered (read first)
Uploaded files **must be written to the persistent volume**, not the image layer.
`config.photosDir` = `server/public/products` is baked into the Docker image (`COPY server/`)
and is **not** node-writable at runtime and is **lost on every redeploy** (we wipe + rebuild).
Only `server/data` and `server/logs` are on the writable `store-data` volume. So uploads go
to a new **`server/data/uploads/`** dir (volume-backed, already `chown node`).

### How images resolve today (so you know what to extend)
- Products carry an `image_seed` (set to the slug on create — see `admin.ts`).
- `helpers.imageUrl(seed)` returns `/api/images/products/<seed>.jpg` **iff** `<seed>.jpg`
  exists in `photosDir`, else the generated `<seed>.svg`.
- `routes/images.ts` serves `photosDir` as static + generates the SVG fallback.

### Server work
- **Multipart parsing:** add `multer` (pure-JS, fits the no-native-deps rule) — the app is
  `express.json({limit:'100kb'})` only today. *Alt:* base64 data-URL in JSON (no dep, but
  raise the limit; multer is cleaner). **Decide first.**
- **Endpoint:** admin-only `POST /api/admin/products/:id/image` (multipart, field `image`).
  Writes to `server/data/uploads/<image_seed>.<ext>`; ignore the client filename (derive the
  name from `image_seed` → no path traversal). Set **`X-Upload-Event: upload-success|failure`**
  (keeps the `X-<Domain>-Event` convention → new Fastly upload-abuse signal).
- **Serve uploads:** extend `imageUrl()` to check `uploadsDir` **before** `photosDir` (then
  SVG), and add `express.static(uploadsDir)` (or a resolver) to `routes/images.ts`.
- **Config:** add `config.uploadsDir` (default `server/data/uploads`, env `UPLOADS_DIR`);
  `db.ts`/Dockerfile already make `server/data` writable — just `mkdirSync` the subdir.
- **Validation (lean into security):** enforce content-type **and magic bytes**
  (jpeg/png/webp), max size (~5 MB), **reject SVG** (or sanitize — SVG = stored XSS),
  sanitized name from `image_seed`. Fastly angle: edge file-upload inspection / size &
  content-type enforcement.
- **Cache-busting:** uploaded images change under the same seed URL, but image responses are
  `immutable` (we already hit this stale-image trap with the drops photo). Append a `?v=<ts>`
  or use a versioned filename so the edge/browser fetch the new file. **Decide the approach.**

### Client work (`client/src/pages/admin/Products.tsx`)
- Add a file input + current-image preview to the create/edit product form; POST the file as
  `FormData` to the new endpoint (either on save or a dedicated "Upload photo" button), then
  refresh the product so the new image shows. Surface validation errors.

### Tests
- Upload success writes the file and the product image resolves to it; rejects oversized /
  non-image / SVG; admin-only (401/403 for a customer); client filename with `../` is ignored.

### Docs to update when built
OpenAPI spec (+ `npm run spec`), OUTCOME-HEADERS (add `X-Upload-Event`), README endpoint
table + admin section, CLAUDE.md routes + `config.uploadsDir`, this doc, PROJECT-STATUS.

### Open decisions for the new session
1. **multer vs base64** (recommend multer). 2. **cache-busting** for changed images
   (recommend `?v=` or versioned filename). 3. upload at **create time too**, or edit-only
   (recommend edit-only first — the product/`image_seed` must exist).

## The recipe (why these are turnkey, not just features)

The app already established a pattern worth reusing for every security-relevant feature:

1. **An outcome header** — `X-Auth-Event: login-success|failure|…` today. Edge rules key
   off the *origin's verdict* instead of guessing from the request. Extend with
   `X-Giftcard-Event`, `X-Payment-Event`, `X-Promo-Event`, etc. (one header, one value
   per response, 1:1 with a Fastly templated signal).
2. **A matching simulator persona** — a new class in [scripts/simulate.mjs](../scripts/simulate.mjs)
   alongside `Shopper`/`Admin`, added to the `actors` array, so the traffic shape exists
   on demand.
3. **A coverage entry** — add the endpoint to the `CANONICAL` list (or a new `SHADOW`
   list, see item 1 below) so the simulator's coverage report tracks it.
4. **The Fastly control it demonstrates** — named per feature below.

Keep every new response header on the `X-<Domain>-Event` convention so one NGWAF
templated-signal mapping covers them all.

---

## Priority 1 — Honeypot + shadow APIs  ⭐ build first

**Why first:** cheapest to build, no new UI to speak of, and it demonstrates two distinct
Fastly capabilities (API Discovery + a near-zero-false-positive bot signal). Right now the
OpenAPI spec *is* the source of truth for every route, so API Discovery has nothing to
find — this deliberately creates undocumented surface.

### Components

**A. `robots.txt` as bait** — new file `client/public/robots.txt` (Vite copies
`client/public/*` into `client/dist`, which the API serves as static in prod).
Allow the real pages, `Disallow` the honeypot path. Well-behaved crawlers obey it;
scrapers that *read* robots.txt to discover "hidden" paths will walk straight into the trap.

```
User-agent: *
Allow: /
Disallow: /vault
Disallow: /api/special-offers
```

**B. An invisible honeypot link** — an `aria-hidden`, visually-hidden `<a href="/vault">`
in the footer ([client/src/components/Layout.tsx](../client/src/components/Layout.tsx)).
Real users never see it (off-screen + `aria-hidden` keeps it out of the a11y tree);
link-following headless bots do. Use an off-screen class, not `display:none` (some bots
skip `display:none`).

**C. The honeypot endpoint** — `GET /api/special-offers`, a new tiny router mounted in
[server/src/app.ts](../server/src/app.ts) **before** `apiNotFound`. Returns `200` with
plausible-but-fake JSON (so a bot keeps engaging), sets a distinctive marker header
(`X-Trap: honeypot`) and logs a distinctive line. **Any** hit is a bot with ~100%
confidence. Deliberately **excluded from `openapi.ts`**.

**D. Shadow / undocumented endpoints** — real routes, deliberately kept out of
`openapi.ts`, that look like forgotten surface:
- `GET /api/v1/orders` — "legacy" alias returning `{ deprecated: true, use: "/api/orders" }`
- `GET /api/internal/metrics` — internal-looking counters (request totals, uptime — same
  data as `/health`, dressed up)
- `GET /api/debug/config` — juicy-looking but returns only non-sensitive, clearly-fake values

These generate real traffic (logged by `requestLogger`) but never appear in the spec →
Fastly API Discovery flags them as unknown/undocumented.

### Simulator changes

- Add a `SHADOW` endpoint list next to `CANONICAL` so the coverage report shows shadow
  surface separately (don't pollute the "documented endpoints" percentage).
- New `Scraper` persona: fetches `/robots.txt`, follows the honeypot link, hammers the
  shadow endpoints and the catalogue. This is your discovery + honeypot traffic generator.

### Fastly demo

- **API Discovery:** `mcp__fastly__api_security_list_discovered_apis` /
  `mcp__fastly__api_security_find_unknown_apis` surface `/api/v1/orders`,
  `/api/internal/metrics`, `/api/debug/config` after the `Scraper` runs.
- **NGWAF:** a custom signal + rule on the honeypot (`req.path == /api/special-offers`
  **or** presence of the `X-Trap` response header) → block/flag the source IP. High
  confidence, zero legitimate traffic.

**Effort:** S (≈ one router file, one static file, one footer link, one persona).
**Risk:** low — additive, no changes to existing routes.

---

## Priority 2 — Gift cards (carding target)  ✅ SHIPPED (balance check + redemption + selling)

Classic carding / balance-enumeration target, and Fastly NGWAF ships **templated** rules
for it (`GC-VAL-ATTEMPT` / `GC-VAL-FAILURE` / `GC-VAL-SUCCESS`) — see the
`fastly-agent-toolkit:fastly-ngwaf` audit skill.

- **Done — data:** `gift_cards` table (`code`, `balance_cents`, `active`) seeded with a
  documented set of test codes ([server/src/seed.ts](../server/src/seed.ts)) whose last
  four digits encode the balance — `PF-GIFT-FULL-0250` ($250), `-GOLD-0100` ($100),
  `-MINI-0025` ($25), `-ZERO-0000` (out of credit — checks at $0, rejected at checkout),
  `-VOID-0000` (denied/409).
- **Done — endpoint:** `POST /api/gift-cards/check` `{ code }` → balance (200) or 404;
  sets `X-Giftcard-Event: giftcard-check-success | giftcard-check-failure` (attempt =
  any request). Documented in the OpenAPI spec.
- **Done — UI:** a real customer-facing balance-check page at `/gift-cards` (linked in the
  footer) — the authentic surface that *is* the carding target.
- **Done — simulator:** `GiftcardBruteforce` persona (`npm run simulate -- --giftcarding`)
  rotating codes → mostly `giftcard-check-failure`, the odd `-success`.
- **Fastly:** NGWAF templated GC-VAL-* rules; velocity of `giftcard-check-failure` from one
  source. **Demo it:** [DEMO-PLAYBOOK.md → A12](DEMO-PLAYBOOK.md).

- **Done — mock redemption at checkout:** the payment intent (`POST /api/payments/intent`)
  accepts an optional `giftCardCode` and subtracts the card's made-up balance from the amount
  charged (capped at the order total). No balance decrement, no ledger, no rollback — the
  credit is simply `order total − amount charged`, so it's reusable and derivable everywhere
  (checkout summary + confirmation). Checkout has an "apply gift card" field
  ([client/src/pages/Checkout.tsx](../client/src/pages/Checkout.tsx)).

- **Done — selling:** `POST /api/gift-cards/purchase` (auth) buys a gift card at a preset
  amount ($25/$50/$100/$250) with a mock card (Luhn-checked; the test cards decline; data
  discarded) and **mints a new funded `PF-GIFT-XXXX-XXXX` code** — immediately usable at the
  balance check and at checkout. Buying gift cards with stolen cards is a classic fraud
  pattern, so it sets `X-Giftcard-Event: giftcard-purchase-success | giftcard-purchase-failure`.
  UI is a "Buy a gift card" panel on the `/gift-cards` page.

---

## Priority 3 — Payment carding signals (CC-VAL-*)  ✅ SHIPPED

Reused the **existing** mock-payment flow — a header + a persona, no new UI.

- **Done:** `X-Payment-Event` header — `payment-attempt` on `POST /api/payments/intent`,
  `payment-success` / `payment-failure` on `POST /api/payments/:id/confirm`
  ([server/src/routes/orders.ts](../server/src/routes/orders.ts)); documented in the
  OpenAPI spec.
- **Done:** `CardFlood` simulator persona (`npm run simulate -- --carding`) — stands up one
  pending order and floods confirm with rotating card numbers (mostly declines + invalid,
  the odd success), leaving the order pending between failures the way real carding does.
- **Fastly:** NGWAF templated `CC-VAL-ATTEMPT/FAILURE/SUCCESS`; card-testing detection.
- **Demo it:** [DEMO-PLAYBOOK.md → A11](DEMO-PLAYBOOK.md).

---

## Priority 4 — Limited "drop" (bot-management showcase)  ✅ SHIPPED

The most visceral Bot Management story and very on-brand for F1 memorabilia.

- **Done — data:** `drop_at` / `drop_per_customer` columns on products (guarded ALTER for
  existing DBs). Seeded with one live drop and one upcoming. Drops are kept **out** of the
  general catalogue.
- **Done — endpoints:** `GET /api/drops` (upcoming + live, soonest first). Add-to-cart and
  order creation reject a not-yet-live drop; order creation enforces the per-customer limit
  (anti-scalping) by counting the customer's prior units.
- **Done — UI:** a `/drops` page (nav-linked) with a live countdown, live/sold-out state, a
  stock-remaining ticker, and challenge-gated add-to-cart.
- **Done — simulator:** `DropBot` persona (`npm run simulate -- --drop`) camps the live drop
  and floods add-to-cart.
- **Fastly:** the add-to-cart challenge holds the line — a headless bot can't get a token, so
  its POSTs are blocked at the edge while a real buyer gets through.
- **Demo it:** [DEMO-PLAYBOOK.md → A13](DEMO-PLAYBOOK.md).

---

## Priority 5 — Promo codes (code brute-forcing)  ✅ SHIPPED

Classic code-guessing target; mirrors the gift-card feature (check endpoint + apply
at checkout).

- **Done — data:** `promo_codes` table (`code`, `kind` `percent|fixed`, `value`,
  `min_subtotal_cents`, `active`) seeded with documented test codes
  ([server/src/seed.ts](../server/src/seed.ts)): `PITSTOP10` (10% off) · `DRS15`
  (15% off) · `BOXBOX` ($20 off) · `PODIUM25` (25% off orders over $200) · `GRIDGONE`
  (expired — denied/409). Everything else is unknown (404).
- **Done — endpoint:** `POST /api/checkout/promo` `{ code }` → discount terms (200),
  404 (unknown), or 409 (expired); sets `X-Promo-Event: promo-success | promo-failure`
  (attempt = any request). Documented in the OpenAPI spec.
- **Done — apply at checkout:** `POST /api/payments/intent` accepts an optional
  `promoCode` and subtracts the discount (computed against the order subtotal, capped)
  from the amount charged — applied **before** any gift card. Min-subtotal codes are
  rejected below their threshold (`PROMO_MIN_SUBTOTAL`). No ledger — the credit is
  `order total − amount charged`, like the gift card.
- **Done — UI:** an "apply promo code" field at checkout
  ([client/src/pages/Checkout.tsx](../client/src/pages/Checkout.tsx)).
- **Done — simulator:** `PromoBruteforce` persona (`npm run simulate -- --promo`)
  rotating guessed codes → mostly `promo-failure`, the odd `-success`.
- **Fastly:** rate-limiting / velocity rule on `promo-failure` from one source.
  **Demo it:** [DEMO-PLAYBOOK.md → A14](DEMO-PLAYBOOK.md).

---

## Priority 6 — Product reviews (UGC → XSS/SQLi target)  ✅ SHIPPED

Free-text user content — the natural landing spot for XSS/SQLi probes and content spam,
a realistic WAF injection surface beyond search.

- **Done — data:** `reviews` table (`product_id`, `user_id`, `author_name`, `rating`
  1–5, `title`, `body`) + `idx_reviews_product`. Seeded with in-character reviews
  ("Arrived faster than a Red Bull pit stop — 10/10").
- **Done — endpoints:** `GET /api/products/:slug/reviews` (public — items + `{ count,
  average }` summary) and `POST /api/products/:slug/reviews` (auth). The POST sets
  `X-Review-Event: review-success | review-failure` (failure on **every** non-success exit
  incl. 401 — auth is checked inside the handler, not via middleware, so the header is
  always set). Documented in the OpenAPI spec.
- **Done — UI:** a reviews section on the product page
  ([client/src/pages/ProductDetail.tsx](../client/src/pages/ProductDetail.tsx)) — summary,
  list, and an auth-gated star-rating + free-text form. Output is escaped by React (no
  `dangerouslySetInnerHTML`), so stored injection payloads render inert.
- **Done — simulator:** `ReviewSpam` persona (`npm run simulate -- --reviews`) posting a
  mix of XSS/SQLi payloads and spam copy at volume; shoppers also read/post genuine reviews.
- **Fastly:** WAF XSS/SQLi signals on the request body; content-spam velocity on
  `review-*`. **Demo it:** [DEMO-PLAYBOOK.md → A15](DEMO-PLAYBOOK.md).

---

## Priority 7 — Search autocomplete (request-velocity / rate-limit)  ✅ SHIPPED

The store's highest-volume endpoint by design — the natural home for edge
rate-limiting / anomalous request-velocity detection.

- **Done — endpoint:** `GET /api/search/suggest?q=&limit=` over the catalogue — lightweight
  typeahead returning matching categories + products (max `limit`, default 6). Queries under
  2 chars return an empty set. Read-only + public, so it stays cacheable. No `X-<Domain>-Event`
  header — the signal is request *volume*, not an outcome verdict (like the honeypot's marker).
- **Done — UI:** debounced (~180 ms) suggestions dropdown in the header search box
  ([client/src/components/Layout.tsx](../client/src/components/Layout.tsx)) — a real user
  pauses between keystrokes; a bot that skips the debounce and floods is the tell.
- **Done — simulator:** `SearchFlood` persona (`npm run simulate -- --search`) hammering the
  endpoint with no debounce/think-time; shoppers also use the typeahead at human cadence.
- **Fastly:** rate-limiting / anomalous request-velocity on `/api/search/suggest` per source.
  **Demo it:** [DEMO-PLAYBOOK.md → A16](DEMO-PLAYBOOK.md).

---

## Priority 8 — Order tracking (enumeration / IDOR)  ✅ SHIPPED

A deliberately low-stakes enumeration / IDOR target — guessable IDs, no auth, but
nothing sensitive to leak.

- **Done — endpoint:** `GET /api/track/:orderId` — **public**, returns status + destination
  city + placed date only, **never any PII** (no name, address, email, items or totals).
  Order IDs are short/guessable (`PF-XXXXXX`) by design. Sets `X-Track-Event: track-found |
  track-miss`. Documented in the OpenAPI spec.
- **Done — UI:** a public `/track` page (linked in the footer) — the authentic surface: enter
  an order number, see status + destination city. No sign-in.
  ([client/src/pages/TrackOrder.tsx](../client/src/pages/TrackOrder.tsx))
- **Done — simulator:** `Enumerator` persona (`npm run simulate -- --enumerate`) walking
  guessed `PF-XXXXXX` IDs → a burst of 404 `track-miss`, the odd seeded hit; shoppers also
  track their own order after checkout.
- **Fastly:** velocity of 404s / `track-miss` from one source → rate-limit or block.
  **Demo it:** [DEMO-PLAYBOOK.md → A17](DEMO-PLAYBOOK.md).

---

## Priority 9 — Contact form (injection payload sink)  ✅ SHIPPED

Another realistic free-text WAF injection sink + form-spam target.

- **Done — endpoint:** `POST /api/contact` `{ name, email, subject?, message }` — stored in a
  `contact_messages` table via a parameterised insert, never rendered as HTML. Sets
  `X-Contact-Event: contact-success | contact-failure`. Documented in the OpenAPI spec.
- **Done — UI:** a `/contact` page (footer-linked) with a name/email/subject/message form
  and a success state ([client/src/pages/Contact.tsx](../client/src/pages/Contact.tsx)).
- **Done — simulator:** `ContactSpam` persona (`npm run simulate -- --contact`) posting a mix
  of XSS/SQLi payloads and spam to the free-text fields; shoppers also send genuine messages.
- **Fastly:** WAF XSS/SQLi signals on the request body + form-spam velocity.
  **Demo it:** [DEMO-PLAYBOOK.md → A18](DEMO-PLAYBOOK.md).

---

## Authenticity polish (no demo agenda — just makes it feel real)

These raise the CDN cache-hit-ratio story too (static, cacheable content):

- ~~**"Paddock Notes" blog**~~ ✅ shipped — `GET /api/posts` + `/api/posts/:slug`, seeded
  in-character posts, `/journal` list + `/journal/:slug` pages (nav-linked). Pure public,
  cacheable content for the edge cache-hit story.
- ~~**Race-calendar banner**~~ ✅ shipped — "Next up: British GP — Silverstone · 2 days to go"
  on the homepage, computed from a client-side 2026 calendar
  ([client/src/components/RaceCalendar.tsx](../client/src/components/RaceCalendar.tsx)).
- ~~**Recently-viewed / trending ticker**~~ ✅ shipped — homepage rail of the visitor's
  recently-viewed pieces (localStorage), falling back to "Trending now" (featured) for a
  first-time visitor ([client/src/components/RecentlyViewed.tsx](../client/src/components/RecentlyViewed.tsx)).
- ~~**In-character empty states**~~ ✅ shipped — e.g. Shop "Off the grid", account orders
  "Your garage is empty". (Product grids already use skeleton loaders.)

**🏁 All authenticity polish is shipped.**

---

## Suggested sequencing

1. ~~**Honeypot + shadow APIs** (P1)~~ ✅ shipped — two Fastly capabilities for the least effort.
2. ~~**Payment carding header** (P3)~~ ✅ shipped — one header + persona over existing flow; unlocks CC-VAL-*.
3. ~~**Gift cards** (P2)~~ ✅ shipped — balance check (GC-VAL-*) + redemption at checkout + selling.
4. ~~**Limited drop** (P4)~~ ✅ shipped — the headline Bot Management showcase.
5. ~~**Promo codes** (P5)~~ ✅ shipped — code-guessing target + apply-at-checkout.
6. ~~**Product reviews** (P6)~~ ✅ shipped — UGC injection surface + content-spam target.
7. ~~**Search autocomplete** (P7)~~ ✅ shipped — highest-volume endpoint + velocity/rate-limit target.
8. ~~**Order tracking** (P8)~~ ✅ shipped — low-stakes enumeration/IDOR target (no PII).
9. ~~**Contact form** (P9)~~ ✅ shipped — free-text WAF injection sink + form spam.
10. ~~Authenticity polish~~ ✅ shipped — blog, race-calendar banner, recently-viewed ticker,
    in-character empty states.

**🏁 Everything on this doc is shipped** — the P1–P9 security-demo roadmap, the gift-card
*selling* follow-up (see P2), and all the authenticity polish below. Each item was
independent; nothing blocked anything else.
