#!/usr/bin/env node
/**
 * Parc Fermé — API traffic simulator.
 *
 * Spins up multiple concurrent virtual users (shoppers + an admin) that perform
 * realistic, full-journey sessions against the API: browsing, search, filtering,
 * product detail, images, cart lifecycle, registration/login, checkout, mock
 * payments (including declines), order history, newsletter signups, and the full
 * admin surface (stats, product CRUD, order management, customer views).
 *
 * The goal is to generate lifelike, varied API traffic so that API-discovery,
 * WAF, bot-management and observability tooling can see every endpoint in use.
 *
 *   npm run simulate                         # 3 shoppers + 1 admin, 60s
 *   npm run simulate -- --users 8 --duration 300
 *   npm run simulate -- --loops 5            # each user runs 5 sessions then stops
 *   npm run simulate -- --no-admin --verbose
 *   API_URL=http://localhost:4000 npm run simulate
 *
 * Flags:
 *   --users N        concurrent shopper sessions     (default 3)
 *   --duration S     run for S seconds               (default 60; ignored if --loops set)
 *   --loops N        each user runs N sessions then exits
 *   --delay MIN-MAX  think-time between actions, ms   (default 500-2000)
 *   --base URL       API base URL                     (default $API_URL or http://localhost:4000)
 *   --no-admin       skip the admin persona
 *   --no-scraper     skip the scraper/bot persona (honeypot + shadow surface)
 *   --carding        add a card-testing persona (payment carding / CC-VAL demo)
 *   --giftcarding    add a gift-card brute-force persona (GC-VAL demo)
 *   --promo          add a promo-code brute-force persona (promo-abuse demo)
 *   --reviews        add a review-spam / injection persona (WAF XSS/SQLi demo)
 *   --search         add a search-suggest flood persona (rate-limit / velocity demo)
 *   --enumerate      add an order-ID enumeration persona (tracking IDOR / 404-velocity demo)
 *   --contact        add a contact-form injection/spam persona (WAF injection demo)
 *   --drop           add a drop-sniping bot persona (bot-management demo)
 *   --verbose        log every request line
 *   --quiet          suppress the periodic status line
 *
 * Env: ADMIN_EMAIL / ADMIN_PASSWORD override the admin persona's credentials
 * (default the demo values) — needed against a hardened deploy where the admin
 * password is env-set/random.
 *
 * Note: the API itself does no rate limiting — that is handled at the edge
 * by Fastly. Heavy runs from one IP may be throttled/blocked there.
 */

// ----------------------------- config -----------------------------

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i !== -1 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);

const BASE = (flag('base', process.env.API_URL) || 'http://localhost:4000').replace(/\/$/, '');
const USERS = Math.max(1, Number(flag('users', '3')));
const LOOPS = flag('loops', null) !== null ? Math.max(1, Number(flag('loops', '1'))) : null;
const DURATION_MS = Number(flag('duration', '60')) * 1000;
const [DELAY_MIN, DELAY_MAX] = (flag('delay', '500-2000').split('-').map(Number));
const WITH_ADMIN = !has('no-admin');
const WITH_SCRAPER = !has('no-scraper');
const WITH_CARDING = has('carding');
const WITH_GIFTCARDING = has('giftcarding');
const WITH_PROMO = has('promo');
const WITH_REVIEWS = has('reviews');
const WITH_SEARCH = has('search');
const WITH_ENUMERATE = has('enumerate');
const WITH_CONTACT = has('contact');
const WITH_DROP = has('drop');
const VERBOSE = has('verbose');
const QUIET = has('quiet');

const TEST_CARDS = {
  ok: '4242424242424242',
  declined: '4000000000000002',
  insufficient: '4000000000009995',
};
const SEEDED_CUSTOMERS = [
  { email: 'ava@demo.dev', password: 'Customer123!' },
  { email: 'noah@demo.dev', password: 'Customer123!' },
  { email: 'imani@demo.dev', password: 'Customer123!' },
  { email: 'lucas@demo.dev', password: 'Customer123!' },
];
// Admin credentials default to the dev/test demo values. Override when running
// against a hardened deployment where the admin password is env-set/random.
const ADMIN = {
  email: process.env.ADMIN_EMAIL ?? 'admin@parcferme.dev',
  password: process.env.ADMIN_PASSWORD ?? 'Admin123!',
};
const SEARCH_TERMS = ['helmet', 'carbon', 'monaco', 'signed', 'race', 'wing', 'scale', 'wheel', 'spa', 'podium'];
// Genuine-looking review copy (the ReviewSpam persona mixes these with injection
// payloads so the WAF sees a realistic spread, not only attack strings).
const REVIEW_COPY = [
  'Arrived faster than a Red Bull pit stop — 10/10.',
  'Exactly as described, provenance paperwork included.',
  'Quality is superb, will buy again.',
  'Bit pricey but worth it for the collection.',
  'Second order from here, consistently great.',
];
// XSS / SQLi probes — the free-text review body is a natural injection sink. The
// origin stores them (React escapes on render); Fastly WAF is what flags them.
const INJECTION_PAYLOADS = [
  "<script>alert(document.cookie)</script>",
  "<img src=x onerror=alert(1)>",
  "\"><svg/onload=alert(1)>",
  "' OR '1'='1",
  "1; DROP TABLE reviews;--",
  "admin'--",
  "{{constructor.constructor('alert(1)')()}}",
  "%3Cscript%3Ealert(1)%3C/script%3E",
];
const SORTS = ['featured', 'price_asc', 'price_desc', 'newest', 'rating'];
// A few seeded gift-card codes so a balance check / brute-force run produces the
// occasional success signal; the rest of the code space is unknown (→ 404).
const SEEDED_GIFTCARDS = [
  'PF-GIFT-FULL-0250',
  'PF-GIFT-GOLD-0100',
  'PF-GIFT-MINI-0025',
];
const GC_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const gcBlock = () => Array.from({ length: 4 }, () => pick(GC_ALPHABET.split(''))).join('');
// Seeded order numbers so an enumeration run scores the occasional hit among the
// 404s; the rest of the PF-XXXXXX space is unknown.
const SEEDED_ORDER_IDS = ['PF-1A7F2K', 'PF-3C9D4M', 'PF-5E2G8P', 'PF-7H4J1R', 'PF-9K6L3T'];
const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const orderIdGuess = () => 'PF-' + Array.from({ length: 6 }, () => pick(ID_ALPHABET.split(''))).join('');
// A few seeded promo codes so a brute-force run produces the occasional success;
// the rest of the guessed code space is unknown (→ 404).
const SEEDED_PROMOS = ['PITSTOP10', 'DRS15', 'BOXBOX'];
const PROMO_GUESSES = ['PITSTOP', 'BOXBOX10', 'DRS20', 'PODIUM', 'GRIDGO', 'RACE20', 'POLE10', 'LAP50', 'SPA15', 'MONZA25', 'PADDOCK', 'FASTLAP'];

// ----------------------------- ansi/util -----------------------------

const c = {
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};
const rand = (min, max) => Math.random() * (max - min) + min;
const randInt = (min, max) => Math.floor(rand(min, max + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const chance = (p) => Math.random() < p;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const think = () => sleep(randInt(DELAY_MIN, DELAY_MAX));

// ----------------------------- metrics -----------------------------

const metrics = new Map(); // "METHOD /template" -> { count, statuses: Map<status,count> }
let totalRequests = 0;
let totalErrors = 0;
const startedAt = Date.now();

function record(template, status) {
  // `template` already includes the method, e.g. "GET /api/products/:slug"
  const key = template;
  let m = metrics.get(key);
  if (!m) {
    m = { count: 0, statuses: new Map() };
    metrics.set(key, m);
  }
  m.count++;
  m.statuses.set(status, (m.statuses.get(status) ?? 0) + 1);
  totalRequests++;
  if (status === 0 || status >= 500) totalErrors++;
}

// Canonical endpoint list (from the OpenAPI spec) for the coverage report.
const CANONICAL = [
  'GET /api/health',
  'POST /api/auth/register',
  'POST /api/auth/login',
  'POST /api/auth/forgot-password',
  'POST /api/auth/reset-password',
  'GET /api/auth/me',
  'GET /api/categories',
  'GET /api/posts',
  'GET /api/posts/:slug',
  'GET /api/products',
  'GET /api/products/featured',
  'GET /api/products/:slug',
  'GET /api/search/suggest',
  'GET /api/products/:slug/reviews',
  'POST /api/products/:slug/reviews',
  'GET /api/images/products/:seed',
  'POST /api/cart',
  'GET /api/cart/:cartId',
  'DELETE /api/cart/:cartId',
  'POST /api/cart/:cartId/items',
  'PATCH /api/cart/:cartId/items/:itemId',
  'DELETE /api/cart/:cartId/items/:itemId',
  'POST /api/orders',
  'GET /api/orders',
  'GET /api/orders/:id',
  'GET /api/track/:orderId',
  'POST /api/payments/intent',
  'POST /api/payments/:paymentId/confirm',
  'POST /api/newsletter',
  'POST /api/contact',
  'POST /api/gift-cards/check',
  'POST /api/gift-cards/purchase',
  'POST /api/checkout/promo',
  'GET /api/drops',
  'GET /api/admin/stats',
  'GET /api/admin/products',
  'POST /api/admin/products',
  'PUT /api/admin/products/:id',
  'DELETE /api/admin/products/:id',
  'GET /api/admin/orders',
  'GET /api/admin/orders/:id',
  'PATCH /api/admin/orders/:id',
  'GET /api/admin/customers',
  'GET /api/admin/customers/:id',
];

// Shadow / undocumented surface — real routes that are absent from the OpenAPI
// spec on purpose (server/src/routes/shadow.ts). Tracked separately from
// CANONICAL so they don't skew documented-endpoint coverage; the Scraper
// persona exercises them so Fastly API Discovery has something to surface.
const SHADOW = [
  'GET /robots.txt',
  'GET /api/special-offers',
  'GET /api/v1/orders',
  'GET /api/internal/metrics',
  'GET /api/debug/config',
];

// ----------------------------- request core -----------------------------

async function call(actor, method, apiPath, template, { body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  let status = 0;
  let json;
  try {
    const res = await fetch(`${BASE}${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    status = res.status;
    const ct = res.headers.get('content-type') ?? '';
    json = ct.includes('application/json') ? await res.json() : undefined;
  } catch {
    status = 0; // network error / server down
  }
  record(template, status);
  if (VERBOSE) {
    const color = status === 0 || status >= 500 ? c.red : status >= 400 ? c.yellow : c.green;
    console.log(`  ${color(String(status).padStart(3))} ${c.dim(actor.name.padEnd(10))} ${method.padEnd(6)} ${apiPath}`);
  }
  return { status, json };
}

// ----------------------------- shopper persona -----------------------------

class Shopper {
  constructor(i) {
    this.name = `shopper-${i}`;
    this.token = null;
    this.email = null;
    this.cartId = null;
    this.lastSlug = null;
  }

  async ensureAuth() {
    if (this.token) return;
    if (chance(0.4)) {
      // register a fresh ephemeral account
      const email = `sim-${Date.now()}-${randInt(1000, 9999)}@sim.dev`;
      const res = await call(this, 'POST', '/api/auth/register', 'POST /api/auth/register', {
        body: { name: `Sim Shopper ${randInt(1, 999)}`, email, password: 'Password1!' },
      });
      if (res.status === 201 && res.json?.token) {
        this.token = res.json.token;
        this.email = email;
        return;
      }
    }
    // log in as a seeded customer
    const cred = pick(SEEDED_CUSTOMERS);
    const res = await call(this, 'POST', '/api/auth/login', 'POST /api/auth/login', { body: cred });
    if (res.status === 200 && res.json?.token) {
      this.token = res.json.token;
      this.email = cred.email;
    }
  }

  async browse() {
    await call(this, 'GET', '/api/products/featured', 'GET /api/products/featured');
    await think();
    await call(this, 'GET', '/api/categories', 'GET /api/categories');
    await think();

    // a few list queries with varied params (good for API discovery / WAF)
    const queries = randInt(1, 3);
    for (let i = 0; i < queries; i++) {
      const params = new URLSearchParams();
      if (chance(0.6)) params.set('search', pick(SEARCH_TERMS));
      if (chance(0.5)) params.set('category', pick(['helmets', 'race-worn', 'models', 'parts', 'prints', 'collectibles']));
      if (chance(0.4)) params.set('sort', pick(SORTS));
      if (chance(0.3)) params.set('minPrice', String(randInt(50, 500)));
      if (chance(0.3)) params.set('maxPrice', String(randInt(800, 5000)));
      params.set('page', String(randInt(1, 2)));
      await call(this, 'GET', `/api/products?${params}`, 'GET /api/products');
      await think();
    }

    // A shopper occasionally reads the Paddock Notes blog (cacheable content —
    // good for the CDN cache-hit story).
    if (chance(0.3)) {
      const list = await call(this, 'GET', '/api/posts', 'GET /api/posts');
      const posts = list.json?.items ?? [];
      if (posts.length) {
        await think();
        await call(this, 'GET', `/api/posts/${pick(posts).slug}`, 'GET /api/posts/:slug');
      }
    }

    // A shopper occasionally uses the search typeahead — types a term a few
    // characters at a time (debounced, ~human cadence), like the header box.
    if (chance(0.5)) {
      const term = pick(SEARCH_TERMS);
      for (let n = 2; n <= term.length && n <= 5; n++) {
        await call(this, 'GET', `/api/search/suggest?q=${term.slice(0, n)}`, 'GET /api/search/suggest');
        await sleep(randInt(120, 280)); // human keystroke gaps
      }
    }

    // A shopper occasionally checks a gift-card balance (a real store feature —
    // and the endpoint the giftcarding persona floods).
    if (chance(0.25)) {
      const code = chance(0.5) ? pick(SEEDED_GIFTCARDS) : `PF-GIFT-${gcBlock()}-${gcBlock()}`;
      await call(this, 'POST', '/api/gift-cards/check', 'POST /api/gift-cards/check', { body: { code } });
      await think();
    }
  }

  async viewProductAndImage() {
    const res = await call(this, 'GET', '/api/products?pageSize=24', 'GET /api/products');
    const items = res.json?.items ?? [];
    if (items.length === 0) return null;
    const product = pick(items);
    await think();
    const detail = await call(this, 'GET', `/api/products/${product.slug}`, 'GET /api/products/:slug');
    // fetch the product image like a real browser (CDN-cacheable asset)
    const imgPath = detail.json?.product?.image ?? product.image;
    if (imgPath) {
      await call(this, 'GET', imgPath, 'GET /api/images/products/:seed');
    }
    // read the reviews section like a real shopper (public, cacheable-ish)
    const p = detail.json?.product ?? product;
    if (chance(0.6)) {
      await call(this, 'GET', `/api/products/${p.slug}/reviews`, 'GET /api/products/:slug/reviews');
    }
    this.lastSlug = p.slug;
    return p;
  }

  async buildCart() {
    const created = await call(this, 'POST', '/api/cart', 'POST /api/cart');
    if (created.status !== 201) return false;
    this.cartId = created.json.cart.id;
    await think();

    const list = await call(this, 'GET', '/api/products?pageSize=24', 'GET /api/products');
    const items = list.json?.items?.filter((p) => p.stock > 0) ?? [];
    if (items.length === 0) return false;

    const n = randInt(1, 3);
    for (let i = 0; i < n; i++) {
      const p = pick(items);
      const add = await call(this, 'POST', `/api/cart/${this.cartId}/items`, 'POST /api/cart/:cartId/items', {
        body: { productId: p.id, qty: randInt(1, 2) },
      });
      // sometimes adjust quantity of the line we just added
      if (add.status === 201 && chance(0.4)) {
        const line = add.json.cart.items.find((it) => it.productId === p.id);
        if (line) {
          await think();
          await call(this, 'PATCH', `/api/cart/${this.cartId}/items/${line.id}`, 'PATCH /api/cart/:cartId/items/:itemId', {
            body: { qty: randInt(1, 3) },
          });
        }
      }
      await think();
    }

    const view = await call(this, 'GET', `/api/cart/${this.cartId}`, 'GET /api/cart/:cartId');
    // occasionally remove a line (abandon part of the cart)
    if (chance(0.45) && view.json?.cart?.items?.length > 1) {
      await think();
      await call(this, 'DELETE', `/api/cart/${this.cartId}/items/${view.json.cart.items[0].id}`, 'DELETE /api/cart/:cartId/items/:itemId');
    }
    return (view.json?.cart?.items?.length ?? 0) > 0;
  }

  async checkout() {
    await this.ensureAuth();
    if (!this.token || !this.cartId) return;

    const order = await call(this, 'POST', '/api/orders', 'POST /api/orders', {
      token: this.token,
      body: {
        cartId: this.cartId,
        shipping: {
          name: 'Sim Shopper',
          line1: `${randInt(1, 999)} Circuit Drive`,
          city: pick(['Portland', 'Austin', 'Reno', 'Denver']),
          postalCode: String(randInt(10000, 99999)),
          country: 'United States',
        },
      },
    });
    if (order.status !== 201) return;
    const orderId = order.json.order.id;
    await think();

    // ~30% of shoppers hit a decline first, then retry with a good card
    if (chance(0.3)) {
      const declineIntent = await call(this, 'POST', '/api/payments/intent', 'POST /api/payments/intent', {
        token: this.token,
        body: { orderId },
      });
      if (declineIntent.status === 201) {
        await think();
        await call(this, 'POST', `/api/payments/${declineIntent.json.payment.id}/confirm`, 'POST /api/payments/:paymentId/confirm', {
          token: this.token,
          body: { card: { number: pick([TEST_CARDS.declined, TEST_CARDS.insufficient]), expMonth: 12, expYear: 2030, cvc: '123', name: 'Sim Shopper' } },
        });
        await think();
      }
    }

    // ~25% of shoppers validate a promo code and apply it at checkout (a real
    // store feature — and the endpoint the promo persona floods).
    let promoCode;
    if (chance(0.25)) {
      const code = chance(0.7) ? pick(SEEDED_PROMOS) : pick(PROMO_GUESSES);
      const res = await call(this, 'POST', '/api/checkout/promo', 'POST /api/checkout/promo', { body: { code } });
      if (res.status === 200) promoCode = res.json?.code;
      await think();
    }

    // ~80% of carts that reach payment complete successfully
    if (chance(0.8)) {
      const intent = await call(this, 'POST', '/api/payments/intent', 'POST /api/payments/intent', {
        token: this.token,
        body: { orderId, promoCode },
      });
      if (intent.status === 201) {
        await think();
        await call(this, 'POST', `/api/payments/${intent.json.payment.id}/confirm`, 'POST /api/payments/:paymentId/confirm', {
          token: this.token,
          body: { card: { number: TEST_CARDS.ok, expMonth: 12, expYear: 2030, cvc: '123', name: 'Sim Shopper' } },
        });
        await think();
        await call(this, 'GET', `/api/orders/${orderId}`, 'GET /api/orders/:id', { token: this.token });
      }
    }

    // review order history
    await think();
    await call(this, 'GET', '/api/orders', 'GET /api/orders', { token: this.token });
    await call(this, 'GET', '/api/auth/me', 'GET /api/auth/me', { token: this.token });

    // occasionally track the order via the public tracking page (no auth)
    if (chance(0.4)) {
      await think();
      await call(this, 'GET', `/api/track/${orderId}`, 'GET /api/track/:orderId');
    }
  }

  async maybeExtras() {
    if (chance(0.3)) {
      await call(this, 'POST', '/api/newsletter', 'POST /api/newsletter', {
        body: { email: `sim-${Date.now()}-${randInt(1000, 9999)}@news.dev` },
      });
    }
    // Occasionally request a password reset (X-Auth-Event: password-reset-attempt),
    // sometimes following the link with a bogus token (password-reset-failure).
    // Realistic ATO-signal traffic for the Fastly NGWAF templated rules.
    if (chance(0.12)) {
      const email = pick([...SEEDED_CUSTOMERS.map((cust) => cust.email), `nobody-${randInt(1000, 9999)}@sim.dev`]);
      await call(this, 'POST', '/api/auth/forgot-password', 'POST /api/auth/forgot-password', { body: { email } });
      if (chance(0.5)) {
        await think();
        await call(this, 'POST', '/api/auth/reset-password', 'POST /api/auth/reset-password', {
          body: { token: `sim-${randInt(100000, 999999)}`, password: 'Password1!' },
        });
      }
    }
    // Occasionally leave a genuine review on a product just viewed (needs auth).
    if (chance(0.2) && this.token && this.lastSlug) {
      await call(this, 'POST', `/api/products/${this.lastSlug}/reviews`, 'POST /api/products/:slug/reviews', {
        token: this.token,
        body: { rating: randInt(3, 5), title: pick(['Recommended', 'Very happy', 'Grid-perfect', '']), body: pick(REVIEW_COPY) },
      });
    }
    // Occasionally buy a gift card (a real store feature — mints a new funded code).
    if (chance(0.12) && this.token) {
      await call(this, 'POST', '/api/gift-cards/purchase', 'POST /api/gift-cards/purchase', {
        token: this.token,
        body: {
          amountCents: pick([2500, 5000, 10000, 25000]),
          card: { number: TEST_CARDS.ok, expMonth: 12, expYear: 2030, cvc: '123', name: 'Sim Shopper' },
        },
      });
    }

    // Occasionally send a genuine contact message (a real store feature — and the
    // endpoint the contact-spam persona floods with injection payloads).
    if (chance(0.12)) {
      await call(this, 'POST', '/api/contact', 'POST /api/contact', {
        body: {
          name: `Sim Shopper ${randInt(1, 999)}`,
          email: `sim-${Date.now()}-${randInt(1000, 9999)}@sim.dev`,
          subject: pick(['Shipping question', 'Provenance', 'Order help', '']),
          message: pick([
            'Do you ship internationally, and is it insured?',
            'Is the certificate of authenticity included with this piece?',
            'Can I combine two orders into one shipment?',
          ]),
        },
      });
    }
    if (chance(0.15) && this.cartId) {
      await call(this, 'DELETE', `/api/cart/${this.cartId}`, 'DELETE /api/cart/:cartId');
    }
    if (chance(0.5)) {
      await call(this, 'GET', '/api/health', 'GET /api/health');
    }
  }

  async session() {
    this.cartId = null;
    await this.browse();
    await this.viewProductAndImage();
    await think();
    const hasItems = await this.buildCart();
    if (hasItems && chance(0.75)) {
      await this.checkout();
    }
    await this.maybeExtras();
  }
}

// ----------------------------- admin persona -----------------------------

class Admin {
  constructor() {
    this.name = 'admin';
    this.token = null;
  }

  async ensureAuth() {
    if (this.token) return;
    const res = await call(this, 'POST', '/api/auth/login', 'POST /api/auth/login', { body: ADMIN });
    if (res.status === 200) this.token = res.json.token;
  }

  async session() {
    await this.ensureAuth();
    if (!this.token) return;
    const t = this.token;

    await call(this, 'GET', '/api/admin/stats', 'GET /api/admin/stats', { token: t });
    await think();
    await call(this, 'GET', '/api/admin/products', 'GET /api/admin/products', { token: t });
    await think();

    // product CRUD
    const created = await call(this, 'POST', '/api/admin/products', 'POST /api/admin/products', {
      token: t,
      body: {
        name: `Sim Lot ${Date.now()}`,
        description: 'Created by the traffic simulator.',
        priceCents: randInt(2000, 200000),
        categoryId: randInt(1, 6),
        stock: randInt(1, 25),
        badge: pick([null, 'New', 'Limited', 'Signed']),
      },
    });
    if (created.status === 201) {
      const id = created.json.product.id;
      await think();
      await call(this, 'PUT', `/api/admin/products/${id}`, 'PUT /api/admin/products/:id', {
        token: t,
        body: {
          name: created.json.product.name,
          description: 'Updated by the simulator.',
          priceCents: created.json.product.priceCents + 1000,
          categoryId: randInt(1, 6),
          stock: randInt(1, 30),
        },
      });
      await think();
      // tidy up most of the time so the catalogue doesn't fill with sim lots
      if (chance(0.8)) {
        await call(this, 'DELETE', `/api/admin/products/${id}`, 'DELETE /api/admin/products/:id', { token: t });
        await think();
      }
    }

    // order management
    const status = pick(['paid', 'shipped', 'delivered']);
    const orders = await call(this, 'GET', `/api/admin/orders?status=${status}`, 'GET /api/admin/orders', { token: t });
    await think();
    const allOrders = await call(this, 'GET', '/api/admin/orders', 'GET /api/admin/orders', { token: t });
    const orderList = allOrders.json?.orders ?? orders.json?.orders ?? [];
    if (orderList.length > 0) {
      const order = pick(orderList);
      await call(this, 'GET', `/api/admin/orders/${order.id}`, 'GET /api/admin/orders/:id', { token: t });
      await think();
      await call(this, 'PATCH', `/api/admin/orders/${order.id}`, 'PATCH /api/admin/orders/:id', {
        token: t,
        body: { status: pick(['paid', 'shipped', 'delivered']) },
      });
      await think();
    }

    // customer views
    const customers = await call(this, 'GET', '/api/admin/customers', 'GET /api/admin/customers', { token: t });
    const custList = customers.json?.customers ?? [];
    if (custList.length > 0) {
      const cust = pick(custList);
      await think();
      await call(this, 'GET', `/api/admin/customers/${cust.id}`, 'GET /api/admin/customers/:id', { token: t });
    }
  }
}

// ----------------------------- scraper / bot persona -----------------------------
// Behaves like an unsophisticated crawler: reads robots.txt to find "hidden"
// paths, follows the honeypot link, probes undocumented surface, and harvests
// the catalogue at speed. Generates the traffic that API Discovery + a honeypot
// NGWAF rule are meant to catch. It never logs in.

class Scraper {
  constructor(id) {
    this.name = `scraper-${id}`;
    this.token = null;
  }

  async session() {
    // Read robots.txt, then walk straight into the path it disallows.
    await call(this, 'GET', '/robots.txt', 'GET /robots.txt');
    await think();
    await call(this, 'GET', '/api/special-offers', 'GET /api/special-offers');
    await think();

    // Probe forgotten / undocumented surface.
    await call(this, 'GET', '/api/v1/orders', 'GET /api/v1/orders');
    await call(this, 'GET', '/api/internal/metrics', 'GET /api/internal/metrics');
    await call(this, 'GET', '/api/debug/config', 'GET /api/debug/config');
    await think();

    // Harvest the full catalogue (price/stock scraping) — big pages, no think.
    for (let page = 1; page <= 3; page++) {
      await call(this, 'GET', `/api/products?page=${page}&pageSize=48`, 'GET /api/products');
    }
  }
}

// ----------------------------- card-testing persona -----------------------------
// Simulates payment carding: authenticate, stand up one pending order, then hammer
// the confirm endpoint with a stream of rotating card numbers — mostly declines and
// invalid (non-Luhn) numbers, with the occasional good card. Declines and invalid
// cards leave the order pending, so the same order can be retried; a rare success
// finalises it and the persona stands up a fresh one. Produces the X-Payment-Event
// attempt/failure/success mix that Fastly NGWAF CC-VAL rules watch for.

const digits16 = () => Array.from({ length: 16 }, () => randInt(0, 9)).join('');

function cardingNumber() {
  const r = Math.random();
  if (r < 0.4) return TEST_CARDS.declined; // 402 card_declined
  if (r < 0.65) return TEST_CARDS.insufficient; // 402 insufficient_funds
  if (r < 0.95) return digits16(); // almost always non-Luhn → 400 invalid
  return TEST_CARDS.ok; // rare success → 200
}

class CardFlood {
  constructor(id) {
    this.name = `carder-${id}`;
    this.token = null;
    this.orderId = null;
  }

  async ensureAuth() {
    if (this.token) return;
    const cred = pick(SEEDED_CUSTOMERS);
    const res = await call(this, 'POST', '/api/auth/login', 'POST /api/auth/login', { body: cred });
    if (res.status === 200 && res.json?.token) this.token = res.json.token;
  }

  async freshOrder() {
    this.orderId = null;
    const cart = await call(this, 'POST', '/api/cart', 'POST /api/cart');
    if (cart.status !== 201) return;
    const cartId = cart.json.cart.id;
    const list = await call(this, 'GET', '/api/products?pageSize=48', 'GET /api/products');
    const items = (list.json?.items ?? []).filter((p) => p.stock > 0);
    if (items.length === 0) return;
    const product = pick(items);
    const add = await call(this, 'POST', `/api/cart/${cartId}/items`, 'POST /api/cart/:cartId/items', {
      token: this.token,
      body: { productId: product.id, qty: 1 },
    });
    if (add.status !== 201) return;
    const order = await call(this, 'POST', '/api/orders', 'POST /api/orders', {
      token: this.token,
      body: {
        cartId,
        shipping: {
          name: 'Card Tester',
          line1: `${randInt(1, 999)} Test Ave`,
          city: 'Reno',
          postalCode: String(randInt(10000, 99999)),
          country: 'United States',
        },
      },
    });
    if (order.status === 201) this.orderId = order.json.order.id;
  }

  async session() {
    await this.ensureAuth();
    if (!this.token) return;
    if (!this.orderId) await this.freshOrder();
    if (!this.orderId) return;

    const bursts = randInt(6, 14);
    for (let i = 0; i < bursts; i++) {
      const intent = await call(this, 'POST', '/api/payments/intent', 'POST /api/payments/intent', {
        token: this.token,
        body: { orderId: this.orderId },
      });
      if (intent.status !== 201) {
        await this.freshOrder();
        if (!this.orderId) return;
        continue;
      }
      const res = await call(
        this,
        'POST',
        `/api/payments/${intent.json.payment.id}/confirm`,
        'POST /api/payments/:paymentId/confirm',
        {
          token: this.token,
          body: {
            card: { number: cardingNumber(), expMonth: 12, expYear: 2030, cvc: String(randInt(100, 999)), name: 'Card Tester' },
          },
        }
      );
      // A success finalises the order — stand up a fresh one to keep testing.
      if (res.status === 200) {
        await this.freshOrder();
        if (!this.orderId) return;
      }
      await sleep(randInt(50, 250)); // fast, bot-like cadence
    }
  }
}

// ----------------------------- gift-card brute-force persona -----------------------------
// Hammers the public gift-card balance-check endpoint with rotating codes —
// almost all unknown (404 / giftcard-check-failure), the odd real one hitting a
// seeded card (200 / giftcard-check-success). That failure stream with a rare
// success is the pattern Fastly NGWAF GC-VAL rules watch for. No auth needed.

function giftcardCode() {
  if (chance(0.12)) return pick(SEEDED_GIFTCARDS); // occasional real hit
  return `PF-GIFT-${gcBlock()}-${gcBlock()}`; // almost always unknown → 404
}

class GiftcardBruteforce {
  constructor(id) {
    this.name = `giftcarder-${id}`;
    this.token = null;
  }

  async session() {
    const guesses = randInt(8, 20);
    for (let i = 0; i < guesses; i++) {
      await call(this, 'POST', '/api/gift-cards/check', 'POST /api/gift-cards/check', {
        body: { code: giftcardCode() },
      });
      await sleep(randInt(30, 180)); // fast, bot-like
    }
  }
}

// ----------------------------- promo-code brute-force persona -----------------------------
// Hammers the public promo-validation endpoint with guessed codes — almost all
// unknown (404 / promo-failure), the odd real one hitting a seeded code (200 /
// promo-success). That failure stream with a rare success is the pattern a Fastly
// velocity / rate-limit rule watches for. No auth needed.

function promoGuess() {
  if (chance(0.1)) return pick(SEEDED_PROMOS); // occasional real hit
  // Plausible-looking guesses plus random alphanumerics → almost all unknown.
  if (chance(0.5)) return pick(PROMO_GUESSES);
  return Array.from({ length: randInt(5, 8) }, () => pick(GC_ALPHABET.split(''))).join('');
}

class PromoBruteforce {
  constructor(id) {
    this.name = `promobrute-${id}`;
    this.token = null;
  }

  async session() {
    const guesses = randInt(8, 20);
    for (let i = 0; i < guesses; i++) {
      await call(this, 'POST', '/api/checkout/promo', 'POST /api/checkout/promo', {
        body: { code: promoGuess() },
      });
      await sleep(randInt(30, 180)); // fast, bot-like
    }
  }
}

// ----------------------------- review-spam / injection persona -----------------------------
// Authenticates, then floods the review endpoint of random products with a mix of
// XSS/SQLi injection payloads and spammy copy. The origin stores them (React
// escapes on render, queries are parameterised — so the app isn't vulnerable);
// Fastly WAF is what flags the injection strings, and the posting velocity is the
// content-spam signal. Also reads reviews (public) between posts.

class ReviewSpam {
  constructor(id) {
    this.name = `reviewspam-${id}`;
    this.token = null;
    this.slugs = [];
  }

  async ensureAuth() {
    if (this.token) return;
    const cred = pick(SEEDED_CUSTOMERS);
    const res = await call(this, 'POST', '/api/auth/login', 'POST /api/auth/login', { body: cred });
    if (res.status === 200 && res.json?.token) this.token = res.json.token;
  }

  async ensureSlugs() {
    if (this.slugs.length) return;
    const list = await call(this, 'GET', '/api/products?pageSize=48', 'GET /api/products');
    this.slugs = (list.json?.items ?? []).map((p) => p.slug);
  }

  async session() {
    await this.ensureAuth();
    if (!this.token) return;
    await this.ensureSlugs();
    if (!this.slugs.length) return;

    const bursts = randInt(8, 18);
    for (let i = 0; i < bursts; i++) {
      const slug = pick(this.slugs);
      // ~70% injection probes, ~30% plain spam — both land in the free-text body.
      const inject = chance(0.7);
      const bodyText = inject ? pick(INJECTION_PAYLOADS) : pick(REVIEW_COPY);
      const title = inject && chance(0.5) ? pick(INJECTION_PAYLOADS) : pick(['Great', 'Buy now', 'Cheap deals', '']);
      await call(this, 'POST', `/api/products/${slug}/reviews`, 'POST /api/products/:slug/reviews', {
        token: this.token,
        body: { rating: randInt(1, 5), title, body: bodyText },
      });
      if (chance(0.4)) {
        await call(this, 'GET', `/api/products/${slug}/reviews`, 'GET /api/products/:slug/reviews');
      }
      await sleep(randInt(30, 180)); // fast, bot-like
    }
  }
}

// ----------------------------- search-suggest flood persona -----------------------------
// Hammers the typeahead endpoint with no debounce and no think-time — the exact
// opposite of a human, who pauses between keystrokes. Generates the request
// velocity that an edge rate-limit / anomalous-velocity rule is meant to catch on
// the store's highest-volume endpoint. No auth needed.

const SEARCH_ALPHA = 'abcdefghijklmnopqrstuvwxyz';

function searchTerm() {
  if (chance(0.5)) return pick(SEARCH_TERMS); // real-looking terms (cache hits)
  // random 2–4 char fragments → mostly cache misses, hammering the origin
  return Array.from({ length: randInt(2, 4) }, () => pick(SEARCH_ALPHA.split(''))).join('');
}

class SearchFlood {
  constructor(id) {
    this.name = `searchflood-${id}`;
    this.token = null;
  }

  async session() {
    const hits = randInt(20, 40);
    for (let i = 0; i < hits; i++) {
      await call(this, 'GET', `/api/search/suggest?q=${searchTerm()}`, 'GET /api/search/suggest');
      await sleep(randInt(10, 60)); // fast, bot-like — no keystroke pauses
    }
  }
}

// ----------------------------- order-ID enumeration persona -----------------------------
// Walks the public order-tracking endpoint with guessed PF-XXXXXX IDs — almost all
// unknown (404 / track-miss), the odd real one hitting a seeded order (200 /
// track-found). No PII is ever exposed (status + city only); the point is the
// enumeration *pattern* — a burst of 404s from one source — for an edge
// rate-limit / block rule. No auth needed.

function trackGuess() {
  if (chance(0.1)) return pick(SEEDED_ORDER_IDS); // occasional real hit
  return orderIdGuess(); // almost always unknown → 404
}

class Enumerator {
  constructor(id) {
    this.name = `enumerator-${id}`;
    this.token = null;
  }

  async session() {
    const guesses = randInt(15, 30);
    for (let i = 0; i < guesses; i++) {
      await call(this, 'GET', `/api/track/${trackGuess()}`, 'GET /api/track/:orderId');
      await sleep(randInt(20, 100)); // fast, bot-like
    }
  }
}

// ----------------------------- contact-form injection / spam persona -----------------------------
// Floods the public contact form with XSS/SQLi payloads and spam in the free-text
// fields — a classic WAF injection sink. The origin stores messages via a
// parameterised insert and never renders them as HTML, so the app isn't
// vulnerable; Fastly's WAF flags the injection strings and the volume is the
// form-spam signal. No auth needed.

class ContactSpam {
  constructor(id) {
    this.name = `contactspam-${id}`;
    this.token = null;
  }

  async session() {
    const bursts = randInt(8, 16);
    for (let i = 0; i < bursts; i++) {
      const inject = chance(0.7);
      await call(this, 'POST', '/api/contact', 'POST /api/contact', {
        body: {
          name: inject ? pick(INJECTION_PAYLOADS) : `Buyer ${randInt(1, 9999)}`,
          email: `spam-${randInt(1000, 9999)}@spam.dev`,
          subject: inject ? pick(INJECTION_PAYLOADS) : pick(['Cheap deals', 'Business proposal', 'RE: your order']),
          message: inject ? pick(INJECTION_PAYLOADS) : pick(REVIEW_COPY),
        },
      });
      await sleep(randInt(30, 180)); // fast, bot-like
    }
  }
}

// ----------------------------- drop-sniping bot persona -----------------------------
// Camps the live limited drop and floods add-to-cart to grab units before real
// buyers — the traffic Fastly Bot Management challenges are meant to stop. This
// client never loads the frontend, so it can't obtain a challenge token; behind
// Fastly, its add-to-cart POSTs to the drop should be blocked at the edge.

class DropBot {
  constructor(id) {
    this.name = `dropbot-${id}`;
    this.token = null;
  }

  async session() {
    const drops = await call(this, 'GET', '/api/drops', 'GET /api/drops');
    const live = (drops.json?.items ?? []).filter((d) => d.drop?.live && d.stock > 0);
    if (live.length === 0) return; // nothing live to snipe right now
    const target = pick(live);

    const rounds = randInt(2, 4);
    for (let r = 0; r < rounds; r++) {
      const cart = await call(this, 'POST', '/api/cart', 'POST /api/cart');
      if (cart.status !== 201) continue;
      const cartId = cart.json.cart.id;
      const grabs = randInt(4, 12);
      for (let i = 0; i < grabs; i++) {
        await call(this, 'POST', `/api/cart/${cartId}/items`, 'POST /api/cart/:cartId/items', {
          body: { productId: target.id, qty: 1 },
        });
        await sleep(randInt(20, 120)); // fast, bot-like
      }
    }
  }
}

// ----------------------------- runner -----------------------------

let running = true;
const deadline = Date.now() + DURATION_MS;

function keepGoing(loopCount) {
  if (!running) return false;
  if (LOOPS !== null) return loopCount < LOOPS;
  return Date.now() < deadline;
}

async function runActor(actor) {
  let loops = 0;
  while (keepGoing(loops)) {
    try {
      await actor.session();
    } catch (err) {
      if (VERBOSE) console.log(c.red(`  ${actor.name} session error: ${err.message}`));
    }
    loops++;
    if (keepGoing(loops)) await think();
  }
  return loops;
}

function statusSummary(statuses) {
  return [...statuses.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([s, n]) => {
      const label = s === 0 ? 'ERR' : String(s);
      const col = s === 0 || s >= 500 ? c.red : s >= 400 ? c.yellow : c.green;
      return `${col(label)}:${n}`;
    })
    .join(' ');
}

function printReport() {
  const elapsed = (Date.now() - startedAt) / 1000;
  console.log('\n' + c.bold('─'.repeat(78)));
  console.log(c.bold('  Endpoint coverage'));
  console.log(c.bold('─'.repeat(78)));

  const keys = [...metrics.keys()].sort();
  const width = Math.max(...keys.map((k) => k.length), 38);
  for (const key of keys) {
    const m = metrics.get(key);
    console.log(`  ${key.padEnd(width)}  ${String(m.count).padStart(4)}  ${statusSummary(m.statuses)}`);
  }

  const hit = new Set([...metrics.keys()]);
  const missed = CANONICAL.filter((e) => !hit.has(e));
  console.log(c.bold('─'.repeat(78)));
  const covered = CANONICAL.length - missed.length;
  const pct = Math.round((covered / CANONICAL.length) * 100);
  console.log(
    `  ${c.bold('Coverage:')} ${covered}/${CANONICAL.length} documented endpoints (${pct}%)` +
      `   ${c.bold('Requests:')} ${totalRequests}   ${c.bold('Errors:')} ${totalErrors}` +
      `   ${c.bold('Rate:')} ${(totalRequests / elapsed).toFixed(1)}/s over ${elapsed.toFixed(0)}s`
  );
  if (missed.length > 0) {
    console.log(c.yellow(`  Not exercised this run: ${missed.join(', ')}`));
  } else {
    console.log(c.green('  ✔ Every documented endpoint was exercised.'));
  }

  const shadowHit = SHADOW.filter((e) => hit.has(e));
  if (shadowHit.length > 0) {
    console.log(c.bold('─'.repeat(78)));
    console.log(
      `  ${c.bold('Shadow/undocumented surface hit')} (not in the OpenAPI spec — should show up in ` +
        `API Discovery):\n  ${c.yellow(shadowHit.join(', '))}`
    );
  }
  console.log('');
}

async function preflight() {
  try {
    const res = await fetch(`${BASE}/api/health`);
    if (!res.ok) throw new Error(`status ${res.status}`);
    const data = await res.json();
    return data;
  } catch (err) {
    console.error(c.red(`\n✘ Cannot reach the API at ${BASE} (${err.message}).`));
    console.error(c.dim('  Start it with `npm run dev` (or `npm run dev:api`) and try again.\n'));
    process.exit(1);
  }
}

// periodic status line
let ticker;
function startTicker() {
  if (QUIET) return;
  ticker = setInterval(() => {
    const elapsed = (Date.now() - startedAt) / 1000;
    const remain = LOOPS !== null ? '' : `  ~${Math.max(0, (deadline - Date.now()) / 1000).toFixed(0)}s left`;
    process.stdout.write(
      c.dim(`  … ${totalRequests} requests · ${(totalRequests / elapsed).toFixed(1)}/s · ${metrics.size} distinct endpoints${remain}\n`)
    );
  }, 5000);
}

process.on('SIGINT', () => {
  running = false;
  console.log(c.yellow('\n  Interrupted — finishing in-flight sessions…'));
});

// ----------------------------- main -----------------------------

const health = await preflight();
console.log(c.bold(`\nParc Fermé traffic simulator → ${BASE}`));
console.log(
  c.dim(
    `  service=${health.service} db=${health.database} · ${USERS} shopper(s)${WITH_ADMIN ? ' + admin' : ''}${WITH_SCRAPER ? ' + scraper' : ''}${WITH_CARDING ? ' + carder' : ''}${WITH_GIFTCARDING ? ' + giftcarder' : ''}${WITH_PROMO ? ' + promobrute' : ''}${WITH_REVIEWS ? ' + reviewspam' : ''}${WITH_SEARCH ? ' + searchflood' : ''}${WITH_ENUMERATE ? ' + enumerator' : ''}${WITH_CONTACT ? ' + contactspam' : ''}${WITH_DROP ? ' + dropbot' : ''} · ` +
      (LOOPS !== null ? `${LOOPS} session(s) each` : `${DURATION_MS / 1000}s`) +
      ` · think ${DELAY_MIN}-${DELAY_MAX}ms`
  )
);
console.log(c.dim('  Press Ctrl-C to stop early and print the coverage report.\n'));

startTicker();

const actors = Array.from({ length: USERS }, (_, i) => new Shopper(i + 1));
if (WITH_ADMIN) actors.push(new Admin());
if (WITH_SCRAPER) actors.push(new Scraper(1));
if (WITH_CARDING) actors.push(new CardFlood(1));
if (WITH_GIFTCARDING) actors.push(new GiftcardBruteforce(1));
if (WITH_PROMO) actors.push(new PromoBruteforce(1));
if (WITH_REVIEWS) actors.push(new ReviewSpam(1));
if (WITH_SEARCH) actors.push(new SearchFlood(1));
if (WITH_ENUMERATE) actors.push(new Enumerator(1));
if (WITH_CONTACT) actors.push(new ContactSpam(1));
if (WITH_DROP) actors.push(new DropBot(1));

await Promise.all(actors.map((a) => runActor(a)));

clearInterval(ticker);
printReport();
process.exit(totalErrors > 0 ? 1 : 0);
