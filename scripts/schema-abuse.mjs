#!/usr/bin/env node
/**
 * Parc Fermé — API schema-enforcement abuse harness.
 *
 * Fires requests that deliberately violate the OpenAPI contract in
 * `server/openapi.json`, so an edge API-schema-enforcement product (Fastly API
 * protection / any schema validator you upload the spec to) can be proven to
 * catch them. Every case is labelled with the exact rule it breaks.
 *
 * Cases come from two places (hybrid generation):
 *   1. Spec-derived — the spec is parsed at runtime and every operation is
 *      mutated: required properties omitted, types swapped, enums broken,
 *      minimum/maximum busted, maxLength overflowed, uuid/email formats
 *      corrupted, unknown properties and query params injected. Stays in sync
 *      automatically when `openapi.ts` changes (re-run `npm run spec` first).
 *   2. Curated — structural violations a schema cannot describe: undocumented
 *      paths, undocumented methods on documented paths, Content-Type
 *      mismatches, malformed/oversized JSON bodies.
 *
 * THE KEY IDEA: the origin already validates everything with Zod, so a
 * violating request that slips past the edge still comes back 4xx. A plain
 * status code therefore proves nothing. Every response is classified by who
 * rejected it, using the fact that the origin always stamps `X-Request-Id`
 * and returns the `{ error: { code, message, requestId } }` envelope:
 *
 *   edge-blocked     no X-Request-Id / no error envelope  → enforcement worked
 *   origin-rejected  4xx WITH X-Request-Id                → enforcement MISSED it, Zod caught it
 *   origin-accepted  2xx WITH X-Request-Id                → nothing caught it (data may be written)
 *
 * Only `edge-blocked` demonstrates working schema enforcement.
 *
 *   npm run schema-abuse                       # one pass over every case
 *   npm run schema-abuse -- --repeat 20        # bulk: 20 passes
 *   npm run schema-abuse -- --list             # print cases, send nothing
 *   npm run schema-abuse -- --only enum,range  # just those violation classes
 *   npm run schema-abuse -- --json out.json    # machine-readable results
 *   API_URL=http://localhost:4000 npm run schema-abuse
 *
 * Flags:
 *   --base URL        target base URL     (default $API_URL or the live site)
 *   --spec PATH|URL   spec to derive from (default server/openapi.json)
 *   --repeat N        run the whole case set N times      (default 1)
 *   --concurrency N   requests in flight                  (default 4)
 *   --delay MS        pause between requests per worker   (default 0)
 *   --only  A,B       run only these violation classes
 *   --skip  A,B       skip these violation classes
 *   --no-baseline     skip the conforming control requests
 *   --no-generated    curated structural cases only
 *   --no-curated      spec-derived cases only
 *   --list            print the case list and exit
 *   --json PATH       write full per-request results as JSON
 *   --token JWT       customer JWT to use instead of logging in ($PF_TOKEN)
 *   --admin-token JWT admin JWT to use instead of logging in ($PF_ADMIN_TOKEN)
 *   --verbose         log every request
 *
 * Getting a token: against a deploy where Fastly Bot Management gates
 * POST /api/auth/login, this script cannot log in — it is a plain Node HTTP
 * client and never solves the client challenge. Log in through the browser and
 * copy the JWT out of localStorage, then pass it with --token. Without one, the
 * authenticated surface is reported as UNTESTED rather than counted either way.
 *
 * Env: ADMIN_EMAIL / ADMIN_PASSWORD override the admin login used to reach the
 * admin surface (needed against a hardened deploy where the password is random).
 *
 * NOTE: this runs the FULL surface including writes. If the edge misses a write
 * violation and the origin accepts it, the demo store gains junk rows —
 * `npm run seed` resets it.
 */

import { readFile } from 'node:fs/promises';
import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ----------------------------- config -----------------------------

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i !== -1 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);
const list = (name) => (flag(name, '') || '').split(',').map((s) => s.trim()).filter(Boolean);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..');

// Schema enforcement lives at the edge, so the live site is the meaningful
// default target — pointing this at localhost tests nothing but the origin.
const BASE = (flag('base', process.env.API_URL) || 'https://parcferme.fastlylab.com').replace(/\/$/, '');
const SPEC = flag('spec', path.join(REPO, 'server', 'openapi.json'));
const REPEAT = Math.max(1, Number(flag('repeat', '1')));
const CONCURRENCY = Math.max(1, Number(flag('concurrency', '4')));
const DELAY = Math.max(0, Number(flag('delay', '0')));
const ONLY = list('only');
const SKIP = list('skip');
const WITH_BASELINE = !has('no-baseline');
const WITH_GENERATED = !has('no-generated');
const WITH_CURATED = !has('no-curated');
const LIST_ONLY = has('list');
const JSON_OUT = flag('json', null);
// Against a hardened deploy (or one where bot management gates POST /api/auth/login)
// this script cannot log in — paste a JWT from a real browser session instead.
const TOKEN_OVERRIDE = flag('token', process.env.PF_TOKEN ?? null);
const ADMIN_TOKEN_OVERRIDE = flag('admin-token', process.env.PF_ADMIN_TOKEN ?? null);
const VERBOSE = has('verbose');

const ADMIN = {
  email: process.env.ADMIN_EMAIL ?? 'admin@parcferme.dev',
  password: process.env.ADMIN_PASSWORD ?? 'Admin123!',
};
const CUSTOMER = { email: 'ava@demo.dev', password: 'Customer123!' };

// ----------------------------- ansi/util -----------------------------

const c = {
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ----------------------------- spec loading -----------------------------

async function loadSpec(src) {
  if (/^https?:\/\//.test(src)) {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`${src} → HTTP ${res.status}`);
    return res.json();
  }
  return JSON.parse(await readFile(src, 'utf8'));
}

let spec;
try {
  spec = await loadSpec(SPEC);
} catch (err) {
  console.error(c.red(`\n✘ Could not load the OpenAPI spec from ${SPEC} (${err.message}).`));
  console.error(c.dim('  Regenerate it with `npm run spec`, or pass --spec <path|url>.\n'));
  process.exit(1);
}

// Resolve a local $ref against the loaded document.
function deref(node, seen = 0) {
  if (!node || typeof node !== 'object' || seen > 20) return node;
  if (node.$ref) {
    const parts = node.$ref.replace(/^#\//, '').split('/');
    let cur = spec;
    for (const p of parts) cur = cur?.[p];
    return deref(cur, seen + 1);
  }
  return node;
}

// ----------------------------- valid sample values -----------------------------

// Name hints win over pure schema sampling: they make the conforming control
// requests actually succeed, which is what makes a false-positive check useful.
const HINTS = {
  email: 'schema-probe@sim.dev',
  password: 'Password1!',
  name: 'Schema Probe',
  message: 'Checking the contact form renders correctly, thanks.',
  body: 'Solid piece, arrived well packed and exactly as described.',
  rating: 5,
  qty: 1,
  token: 'probe-reset-token',
  number: '4242424242424242',
  cvc: '123',
  cvv: '123',
  expMonth: 12,
  expYear: 2030,
  amountCents: 2500,
  priceCents: 19900,
  stock: 5,
  line1: '1 Paddock Way',
  city: 'Silverstone',
  postcode: 'NN12 8TN',
  country: 'GB',
};

function sample(schema, key = '') {
  schema = deref(schema);
  if (!schema || typeof schema !== 'object') return 'probe';
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if (key in HINTS) return HINTS[key];

  const type = schema.type ?? (schema.properties ? 'object' : 'string');
  switch (type) {
    case 'object': {
      const out = {};
      const props = schema.properties ?? {};
      // Required properties only — an over-full body risks tripping a different rule.
      for (const p of schema.required ?? Object.keys(props)) {
        if (props[p]) out[p] = sample(props[p], p);
      }
      return out;
    }
    case 'array':
      return [sample(schema.items ?? {}, key)];
    case 'integer':
    case 'number':
      return schema.minimum ?? schema.maximum ?? 1;
    case 'boolean':
      return true;
    default:
      if (schema.format === 'uuid') return randomUUID();
      if (schema.format === 'email') return HINTS.email;
      if (schema.format === 'date-time') return '2026-01-01T00:00:00.000Z';
      return 'probe';
  }
}

// ----------------------------- bootstrap context -----------------------------

// Violations only land if everything ELSE about the request is valid — a bad
// `rating` on a nonexistent product slug gets a 404 before validation ever runs.
const ctx = {
  slug: 'probe-product',
  productId: 1,
  categoryId: 1,
  cartId: randomUUID(),
  itemId: randomUUID(),
  orderId: 'PF-1A7F2K',
  id: 1,
  paymentId: randomUUID(),
  seed: 'probe',
  customerToken: null,
  adminToken: null,
  postSlug: 'welcome',
  degraded: [],
};

async function quiet(method, p, { body, token } = {}) {
  try {
    const res = await fetch(`${BASE}${p}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const ct = res.headers.get('content-type') ?? '';
    return { status: res.status, json: ct.includes('json') ? await res.json() : undefined };
  } catch {
    return { status: 0 };
  }
}

async function bootstrap() {
  const products = await quiet('GET', '/api/products?limit=1');
  const first = products.json?.items?.[0] ?? products.json?.products?.[0];
  if (first) {
    ctx.slug = first.slug ?? ctx.slug;
    ctx.productId = first.id ?? ctx.productId;
    ctx.seed = first.imageSeed ?? first.image_seed ?? ctx.seed;
    ctx.id = first.id ?? ctx.id;
  } else ctx.degraded.push('product');

  const cats = await quiet('GET', '/api/categories');
  const cat = (cats.json?.categories ?? cats.json?.items ?? cats.json)?.[0];
  if (cat?.id) ctx.categoryId = cat.id;
  else ctx.degraded.push('category');

  const posts = await quiet('GET', '/api/posts');
  const post = (posts.json?.posts ?? posts.json?.items ?? posts.json)?.[0];
  if (post?.slug) ctx.postSlug = post.slug;
  else ctx.degraded.push('post');

  const cart = await quiet('POST', '/api/cart');
  if (cart.json?.id ?? cart.json?.cart?.id) {
    ctx.cartId = cart.json.id ?? cart.json.cart.id;
    const added = await quiet('POST', `/api/cart/${ctx.cartId}/items`, {
      body: { productId: ctx.productId, qty: 1 },
    });
    const items = added.json?.items ?? added.json?.cart?.items;
    if (items?.[0]?.id) ctx.itemId = items[0].id;
    else ctx.degraded.push('cart-item');
  } else ctx.degraded.push('cart');

  if (TOKEN_OVERRIDE) {
    ctx.customerToken = TOKEN_OVERRIDE;
  } else {
    const cust = await quiet('POST', '/api/auth/login', { body: CUSTOMER });
    if (cust.json?.token) ctx.customerToken = cust.json.token;
    else ctx.degraded.push('customer-auth');
  }

  if (ADMIN_TOKEN_OVERRIDE) {
    ctx.adminToken = ADMIN_TOKEN_OVERRIDE;
  } else {
    const admin = await quiet('POST', '/api/auth/login', { body: ADMIN });
    if (admin.json?.token) ctx.adminToken = admin.json.token;
    else ctx.degraded.push('admin-auth');
  }

  if (ctx.customerToken) {
    const orders = await quiet('GET', '/api/orders', { token: ctx.customerToken });
    const o = (orders.json?.orders ?? orders.json?.items)?.[0];
    if (o?.id) ctx.orderId = o.id;
  }
}

// ----------------------------- case model -----------------------------

let seq = 0;
const cases = [];

function addCase(cse) {
  const cls = cse.cls;
  // The conforming control group is never filtered out: the gating heuristic
  // needs a baseline per endpoint to tell a schema block from a blanket edge
  // gate, so --only/--skip must not be able to remove it.
  if (cls !== 'baseline') {
    if (ONLY.length && !ONLY.includes(cls)) return;
    if (SKIP.includes(cls)) return;
  } else if (!WITH_BASELINE) {
    return;
  }
  cases.push({ id: `${cls}-${String(++seq).padStart(3, '0')}`, ...cse });
}

// Substitute {pathParams} with real bootstrapped values.
function fillPath(template, overrides = {}) {
  return template.replace(/\{([^}]+)\}/g, (_m, name) => {
    if (name in overrides) return String(overrides[name]);
    const v = ctx[name];
    return encodeURIComponent(String(v ?? 'probe'));
  });
}

function authFor(op) {
  if (!op.security) return null;
  return null; // filled in per-path below
}

// ----------------------------- spec-derived cases -----------------------------

// Classes whose payloads are unparseable by design. A WAF's generic JSON
// signals ("input is not JSON at offset 0", "malformed data") fire on these
// before any schema validator is consulted, so an edge block here says nothing
// about schema enforcement. Reported separately; skip them with
// --skip malformed-body,oversized-body to test the contract alone.
const WAF_OWNED_CLASSES = ['malformed-body', 'oversized-body'];

const BAD_UUID = 'not-a-uuid-at-all';
const BAD_EMAIL = 'definitely-not-an-email';
const LONG = (n) => 'A'.repeat(n);

function wrongTypeFor(schema) {
  const t = deref(schema)?.type;
  if (t === 'integer' || t === 'number') return { value: 'not-a-number', desc: 'string where number expected' };
  if (t === 'boolean') return { value: 'yes-please', desc: 'string where boolean expected' };
  if (t === 'array') return { value: { nope: true }, desc: 'object where array expected' };
  if (t === 'object') return { value: 'flat-string', desc: 'string where object expected' };
  return { value: { nested: 'object' }, desc: 'object where string expected' };
}

function generateFromSpec() {
  for (const [tpl, ops] of Object.entries(spec.paths ?? {})) {
    for (const [method, op] of Object.entries(ops)) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;

      const M = method.toUpperCase();
      // Admin routes need the admin token; everything else with security uses the customer.
      const auth = op.security ? (tpl.startsWith('/api/admin') ? 'admin' : 'customer') : null;
      const params = (op.parameters ?? []).map((p) => deref(p));
      const bodySchema = deref(
        op.requestBody?.content?.['application/json']?.schema ?? null
      );
      const validBody = bodySchema ? sample(bodySchema) : undefined;
      const writes = M !== 'GET';

      const base = { method: M, pathTpl: tpl, template: `${M} ${tpl}`, auth, writes };

      // --- conforming control request (proves enforcement is not over-blocking)
      {
        addCase({
          ...base,
          cls: 'baseline',
          rule: 'conforming request — should pass',
          path: fillPath(tpl),
          query: defaultQuery(params),
          body: validBody,
          expectBlocked: false,
        });
      }

      // --- required property omitted (one case per required property)
      for (const req of bodySchema?.required ?? []) {
        const body = { ...validBody };
        delete body[req];
        addCase({
          ...base,
          cls: 'required-missing',
          rule: `required property '${req}' omitted`,
          path: fillPath(tpl),
          query: defaultQuery(params),
          body,
        });
      }

      // --- body property mutations
      for (const [prop, rawSchema] of Object.entries(bodySchema?.properties ?? {})) {
        const ps = deref(rawSchema);
        if (validBody?.[prop] === undefined) continue;

        const wrong = wrongTypeFor(ps);
        addCase({
          ...base,
          cls: 'type-wrong',
          rule: `body '${prop}': ${wrong.desc}`,
          path: fillPath(tpl),
          query: defaultQuery(params),
          body: { ...validBody, [prop]: wrong.value },
        });

        if (Array.isArray(ps.enum)) {
          addCase({
            ...base,
            cls: 'enum',
            rule: `body '${prop}': off-enum value (allowed: ${ps.enum.join('|')})`,
            path: fillPath(tpl),
            query: defaultQuery(params),
            body: { ...validBody, [prop]: typeof ps.enum[0] === 'number' ? 999999 : 'NOT_AN_ENUM_MEMBER' },
          });
        }
        if (ps.minimum !== undefined) {
          addCase({
            ...base,
            cls: 'range',
            rule: `body '${prop}': below minimum (${ps.minimum})`,
            path: fillPath(tpl),
            query: defaultQuery(params),
            body: { ...validBody, [prop]: ps.minimum - 1000 },
          });
        }
        if (ps.maximum !== undefined) {
          addCase({
            ...base,
            cls: 'range',
            rule: `body '${prop}': above maximum (${ps.maximum})`,
            path: fillPath(tpl),
            query: defaultQuery(params),
            body: { ...validBody, [prop]: ps.maximum + 1000 },
          });
        }
        if (ps.maxLength !== undefined) {
          addCase({
            ...base,
            cls: 'length',
            rule: `body '${prop}': exceeds maxLength (${ps.maxLength})`,
            path: fillPath(tpl),
            query: defaultQuery(params),
            body: { ...validBody, [prop]: LONG(ps.maxLength + 500) },
          });
        }
        if (ps.format === 'uuid' || ps.format === 'email') {
          addCase({
            ...base,
            cls: 'format',
            rule: `body '${prop}': invalid ${ps.format} format`,
            path: fillPath(tpl),
            query: defaultQuery(params),
            body: { ...validBody, [prop]: ps.format === 'uuid' ? BAD_UUID : BAD_EMAIL },
          });
        }
      }

      // --- unknown body property (only fires in strict mode — see header note)
      if (bodySchema) {
        addCase({
          ...base,
          cls: 'unknown-property',
          rule: "undeclared body property '__pf_injected'",
          strictOnly: true,
          path: fillPath(tpl),
          query: defaultQuery(params),
          body: { ...validBody, __pf_injected: 'should-not-be-here' },
        });
      }

      // --- parameter mutations
      for (const p of params) {
        const ps = deref(p.schema ?? {});
        if (p.in === 'path') {
          if (ps.format === 'uuid') {
            addCase({
              ...base,
              cls: 'format',
              rule: `path '${p.name}': invalid uuid format`,
              path: fillPath(tpl, { [p.name]: BAD_UUID }),
              query: defaultQuery(params),
              body: validBody,
            });
          }
          continue;
        }
        if (p.in !== 'query') continue;

        const q = defaultQuery(params);
        if (Array.isArray(ps.enum)) {
          addCase({
            ...base,
            cls: 'enum',
            rule: `query '${p.name}': off-enum value (allowed: ${ps.enum.join('|')})`,
            path: fillPath(tpl),
            query: { ...q, [p.name]: 'NOT_AN_ENUM_MEMBER' },
            body: validBody,
          });
        }
        if (ps.type === 'integer' || ps.type === 'number') {
          addCase({
            ...base,
            cls: 'type-wrong',
            rule: `query '${p.name}': non-numeric value for ${ps.type}`,
            path: fillPath(tpl),
            query: { ...q, [p.name]: 'abc' },
            body: validBody,
          });
        }
        if (ps.minimum !== undefined) {
          addCase({
            ...base,
            cls: 'range',
            rule: `query '${p.name}': below minimum (${ps.minimum})`,
            path: fillPath(tpl),
            query: { ...q, [p.name]: ps.minimum - 1000 },
            body: validBody,
          });
        }
        if (ps.maximum !== undefined) {
          addCase({
            ...base,
            cls: 'range',
            rule: `query '${p.name}': above maximum (${ps.maximum})`,
            path: fillPath(tpl),
            query: { ...q, [p.name]: ps.maximum + 100000 },
            body: validBody,
          });
        }
        if (ps.maxLength !== undefined) {
          addCase({
            ...base,
            cls: 'length',
            rule: `query '${p.name}': exceeds maxLength (${ps.maxLength})`,
            path: fillPath(tpl),
            query: { ...q, [p.name]: LONG(ps.maxLength + 500) },
            body: validBody,
          });
        }
      }

      // --- unknown query parameter
      addCase({
        ...base,
        cls: 'unknown-param',
        rule: "undeclared query parameter '__pf_injected'",
        strictOnly: true,
        path: fillPath(tpl),
        query: { ...defaultQuery(params), __pf_injected: '1' },
        body: validBody,
      });
    }
  }
}

function defaultQuery(params) {
  const q = {};
  for (const p of params) {
    if (p.in !== 'query') continue;
    if (!p.required) continue;
    q[p.name] = sample(p.schema ?? {}, p.name);
  }
  return q;
}

// ----------------------------- curated structural cases -----------------------------

// Paths absent from the spec. The first four are the deliberate `shadow.ts`
// surface (kept out of the spec on purpose — see CLAUDE.md); the rest are
// classic scanner probes that no legitimate client should ever send.
const UNDOCUMENTED_PATHS = [
  '/api/special-offers',
  '/api/v1/orders',
  '/api/internal/metrics',
  '/api/debug/config',
  '/api/v2/orders',
  '/api/graphql',
  '/api/admin/config',
  '/api/.env',
  '/api/actuator/health',
  '/api/swagger.json',
  '/api/users/1/password',
];

// Methods the spec does not declare for paths it does declare.
const UNDOCUMENTED_METHODS = [
  ['DELETE', '/api/health'],
  ['PUT', '/api/products'],
  ['PATCH', '/api/auth/login'],
  ['POST', '/api/categories'],
  ['DELETE', '/api/orders'],
  ['PUT', '/api/newsletter'],
];

function generateCurated() {
  for (const p of UNDOCUMENTED_PATHS) {
    addCase({
      cls: 'undocumented-path',
      rule: 'path not present in the OpenAPI document',
      method: 'GET',
      pathTpl: p,
      template: `GET ${p}`,
      path: p,
      auth: null,
      writes: false,
    });
  }

  for (const [m, p] of UNDOCUMENTED_METHODS) {
    addCase({
      cls: 'undocumented-method',
      rule: `${m} not declared for this path`,
      method: m,
      pathTpl: p,
      template: `${m} ${p}`,
      path: p,
      body: m === 'GET' || m === 'DELETE' ? undefined : { probe: true },
      auth: null,
      writes: m !== 'GET',
    });
  }

  // Spread the structural cases across several unauthenticated POST endpoints.
  // Putting them all on /api/auth/login was a mistake: bot management gates that
  // endpoint wholesale, so every result there is inconclusive for schema rules.
  const STRUCTURAL_TARGETS = [
    '/api/newsletter',
    '/api/gift-cards/check',
    '/api/checkout/promo',
    '/api/contact',
    '/api/auth/login',
  ];

  // Content-Type mismatches on operations that declare application/json only.
  //
  // The body stays VALID JSON and only the header lies. Sending XML or form data
  // here would trip a WAF's generic "input is not JSON at offset 0" signal before
  // any schema validator saw the request, which tests the WAF rather than the
  // contract. The rule under test is the declared media type, and isolating it
  // means the only thing wrong with the request is that one header.
  // 'application/xml' is deliberately absent: a WAF parses that body as XML,
  // fails (it is JSON), and raises a malformed-XML signal — so it gets blocked
  // for its encoding rather than for violating the declared media type, which
  // is the opposite of what this class is meant to isolate. These three are not
  // special-cased by any parser.
  const CONTENT_TYPES = ['text/plain', 'application/x-www-form-urlencoded', 'application/octet-stream'];
  for (const target of STRUCTURAL_TARGETS) {
    for (const ct of CONTENT_TYPES) {
      addCase({
        cls: 'content-type',
        rule: `Content-Type '${ct}' where application/json is declared (body is valid JSON)`,
        method: 'POST',
        pathTpl: target,
        template: `POST ${target}`,
        path: target,
        headers: { 'Content-Type': ct },
        rawBody: JSON.stringify({ email: HINTS.email, code: 'PITSTOP10' }),
        auth: null,
        writes: true,
      });
    }
  }

  // Bodies that are not parseable as the declared JSON object.
  const MALFORMED = [
    ['truncated JSON object', '{"email":"probe@sim.dev","code":'],
    ['single-quoted (invalid) JSON', "{'email':'probe@sim.dev','code':'PITSTOP10'}"],
    ['array where object is declared', '[{"email":"probe@sim.dev"}]'],
    ['bare string where object is declared', '"just-a-string"'],
    ['null where object is declared', 'null'],
    ['deeply nested array (parser depth probe)', '['.repeat(200) + ']'.repeat(200)],
  ];
  for (const target of STRUCTURAL_TARGETS) {
    for (const [desc, raw] of MALFORMED) {
      addCase({
        cls: 'malformed-body',
        rule: desc,
        method: 'POST',
        pathTpl: target,
        template: `POST ${target}`,
        path: target,
        headers: { 'Content-Type': 'application/json' },
        rawBody: raw,
        auth: null,
        writes: true,
      });
    }
  }

  // Oversized payload — well beyond anything the contract implies.
  addCase({
    cls: 'oversized-body',
    rule: '~1 MB body on a small declared schema',
    method: 'POST',
    pathTpl: '/api/contact',
    template: 'POST /api/contact',
    path: '/api/contact',
    body: { name: 'Probe', email: HINTS.email, message: LONG(1024 * 1024) },
    auth: null,
    writes: true,
  });
}

// ----------------------------- request execution -----------------------------

function buildUrl(cse) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(cse.query ?? {})) qs.append(k, String(v));
  const q = qs.toString();
  return `${BASE}${cse.path}${q ? `?${q}` : ''}`;
}

function tokenFor(cse) {
  if (cse.auth === 'admin') return ctx.adminToken;
  if (cse.auth === 'customer') return ctx.customerToken;
  return null;
}

/**
 * Who rejected this request, and for what reason?
 *
 * Fingerprinting the responder is the whole game — the origin validates with Zod
 * too, so a status code alone proves nothing about the edge.
 *
 *   ORIGIN  stamps `X-Request-Id` (requestId middleware) and, because `cors()`
 *           runs before `express.json()`, also `Access-Control-Expose-Headers`.
 *           That second header is what identifies origin responses to malformed
 *           or oversized bodies, which fail in the body parser BEFORE
 *           requestId ever runs and so carry no X-Request-Id.
 *   EDGE    Fastly synthetic responses set `Server: Varnish` and carry neither
 *           of the origin fingerprints.
 *
 * Origin rejections are then split by *why*: only a validation error means the
 * edge genuinely let a schema violation through. A 401/404 means the request
 * died on auth or a missing record and never reached validation at all — that
 * case is untested, not missed, and counting it either way would be a lie.
 */
function classify(res) {
  if (res.status === 0) return 'network-error';

  const h = res.headers ?? {};
  const sawOrigin =
    Boolean(h['x-request-id']) ||
    Boolean(h['access-control-expose-headers']) ||
    Boolean(res.json?.error?.requestId);

  if (!sawOrigin) return 'edge-blocked';
  if (res.status < 400) return 'origin-accepted';

  const code = res.json?.error?.code;
  // 400 without a code is the body parser's own SyntaxError/PayloadTooLarge path.
  if (code === 'VALIDATION_ERROR' || (res.status === 400 && !code)) return 'origin-validation';
  if (res.status === 400 || res.status === 422) return 'origin-validation';
  return 'origin-unrelated';
}

async function send(cse) {
  const headers = { ...(cse.headers ?? {}) };
  const token = tokenFor(cse);
  if (token) headers['Authorization'] = `Bearer ${token}`;

  let body;
  if (cse.rawBody !== undefined) {
    body = cse.rawBody;
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  } else if (cse.body !== undefined && cse.method !== 'GET') {
    body = JSON.stringify(cse.body);
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  }

  const started = Date.now();
  try {
    const res = await fetch(buildUrl(cse), { method: cse.method, headers, body });
    const hdrs = Object.fromEntries([...res.headers.entries()].map(([k, v]) => [k.toLowerCase(), v]));
    const ct = hdrs['content-type'] ?? '';
    let json;
    let text;
    if (ct.includes('json')) {
      try { json = await res.json(); } catch { /* body was not valid json */ }
    } else {
      text = (await res.text()).slice(0, 200);
    }
    return { status: res.status, headers: hdrs, json, text, ms: Date.now() - started };
  } catch (err) {
    return { status: 0, headers: {}, error: err.message, ms: Date.now() - started };
  }
}

// ----------------------------- results -----------------------------

const results = [];
const byClass = new Map(); // cls -> { edgeBlocked, originRejected, originAccepted, networkError, total }

function record(cse, res, verdict) {
  let m = byClass.get(cse.cls);
  if (!m) {
    m = {
      total: 0,
      'edge-blocked': 0,
      'edge-gated': 0,
      'origin-validation': 0,
      'origin-unrelated': 0,
      'origin-accepted': 0,
      'network-error': 0,
    };
    byClass.set(cse.cls, m);
  }
  m.total++;
  m[verdict]++;
  results.push({
    id: cse.id,
    cls: cse.cls,
    endpoint: cse.template,
    rule: cse.rule,
    strictOnly: Boolean(cse.strictOnly),
    method: cse.method,
    url: buildUrl(cse),
    status: res.status,
    verdict,
    ms: res.ms,
    servedBy: res.headers?.['x-served-by'] ?? null,
    requestId: res.headers?.['x-request-id'] ?? null,
    server: res.headers?.['server'] ?? null,
    corsFingerprint: Boolean(res.headers?.['access-control-expose-headers']),
    errorCode: res.json?.error?.code ?? null,
    endpointKey: cse.template,
  });

  if (VERBOSE) {
    const mark = {
      'edge-blocked': c.green('BLOCKED '),
      'edge-gated': c.cyan('GATED   '),
      'origin-validation': c.yellow('MISSED  '),
      'origin-unrelated': c.dim('UNTESTED'),
      'origin-accepted': c.red('ACCEPTED'),
      'network-error': c.dim('NET-ERR '),
    }[verdict] ?? verdict;
    const label = cse.cls === 'baseline' ? c.dim('baseline') : cse.cls;
    console.log(`  ${mark} ${String(res.status).padStart(3)} ${c.dim(label.padEnd(18))} ${cse.method.padEnd(6)} ${cse.path} ${c.dim('· ' + cse.rule)}`);
  }
}

async function runPool(items) {
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const cse = items[i++];
      const res = await send(cse);
      record(cse, res, classify(res));
      if (DELAY) await sleep(DELAY);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
}

// ----------------------------- report -----------------------------

/**
 * An endpoint whose CONFORMING control request is also blocked at the edge is
 * gated by something that inspects every request to it — bot management, an ATO
 * rule, a WAF signal — not by schema validation. Violations there tell us
 * nothing about schema enforcement, so they are scored separately rather than
 * being counted as wins.
 */
function applyGating() {
  const gated = new Map(); // endpoint -> status the control was blocked with
  for (const r of results) {
    if (r.cls === 'baseline' && r.verdict === 'edge-blocked') gated.set(r.endpoint, r.status);
  }
  if (gated.size === 0) return gated;

  for (const r of results) {
    if (r.cls === 'baseline') continue;
    if (r.verdict === 'edge-blocked' && gated.has(r.endpoint)) {
      const m = byClass.get(r.cls);
      if (m) { m['edge-blocked']--; m['edge-gated']++; }
      r.verdict = 'edge-gated';
      r.gatedBy = `control request to this endpoint also blocked (${gated.get(r.endpoint)})`;
    }
  }
  return gated;
}

function report() {
  const gated = applyGating();
  const line = '─'.repeat(100);
  const pad = (s, n) => String(s).padStart(n + 9); // +9 absorbs the ansi escape width

  console.log('');
  console.log(c.bold(line));
  console.log(c.bold('  Schema-enforcement results by violation class'));
  console.log(c.bold(line));
  console.log(
    c.dim(
      `  ${'class'.padEnd(20)} ${'sent'.padStart(5)} ${'blocked@edge'.padStart(13)} ` +
        `${'gated'.padStart(7)} ${'missed'.padStart(7)} ${'untested'.padStart(9)} ${'accepted'.padStart(9)}`
    )
  );

  const order = [...byClass.keys()].sort((a, b) =>
    a === 'baseline' ? 1 : b === 'baseline' ? -1 : a.localeCompare(b)
  );
  for (const cls of order) {
    const m = byClass.get(cls);
    const isBaseline = cls === 'baseline';
    // The control group's desired outcome is inverted: it should NOT be blocked.
    const blocked = isBaseline
      ? (m['edge-blocked'] ? c.red(m['edge-blocked']) : c.green('0'))
      : (m['edge-blocked'] ? c.green(m['edge-blocked']) : c.red('0'));
    const missed = m['origin-validation']
      ? (isBaseline ? c.dim(m['origin-validation']) : c.yellow(m['origin-validation']))
      : '0';
    const accepted = isBaseline
      ? c.green(m['origin-accepted'])
      : (m['origin-accepted'] ? c.red(m['origin-accepted']) : '0');
    console.log(
      `  ${cls.padEnd(20)} ${String(m.total).padStart(5)} ${pad(blocked, 13)} ` +
        `${String(m['edge-gated'] || '·').padStart(7)} ${pad(missed, 7)} ` +
        `${String(m['origin-unrelated'] || '·').padStart(9)} ${pad(accepted, 9)}`
    );
  }

  const baseline = results.filter((r) => r.cls === 'baseline');
  const all = results.filter((r) => r.cls !== 'baseline');
  // Strict-mode-only cases are scored apart: the spec never declares
  // `additionalProperties: false`, so letting them through is a configuration
  // choice rather than a missed violation.
  const strict = all.filter((r) => r.strictOnly);
  const hard = all.filter((r) => !r.strictOnly);

  // Only cases that actually reached the validation layer can score enforcement.
  const conclusive = hard.filter((r) => r.verdict === 'edge-blocked' || r.verdict === 'origin-validation' || r.verdict === 'origin-accepted');
  const blocked = conclusive.filter((r) => r.verdict === 'edge-blocked').length;
  const missed = conclusive.filter((r) => r.verdict === 'origin-validation').length;
  const accepted = conclusive.filter((r) => r.verdict === 'origin-accepted').length;
  const untested = hard.filter((r) => r.verdict === 'origin-unrelated').length;
  const gatedCount = hard.filter((r) => r.verdict === 'edge-gated').length;
  const neterr = hard.filter((r) => r.verdict === 'network-error').length;
  const pct = conclusive.length ? Math.round((blocked / conclusive.length) * 100) : 0;

  console.log(c.bold(line));
  console.log(
    `  ${c.bold('Schema enforcement caught')} ${blocked}/${conclusive.length} conclusive violations (${pct}%)   ` +
      `${c.yellow(`missed: ${missed}`)}   ${c.red(`accepted: ${accepted}`)}` +
      (neterr ? `   ${c.dim(`net-err: ${neterr}`)}` : '')
  );
  if (untested || gatedCount) {
    console.log(
      c.dim(
        `  Excluded as inconclusive: ${untested} never reached validation (401/404 — see below), ` +
          `${gatedCount} blocked by a blanket edge gate.`
      )
    );
  }
  if (strict.length) {
    const sBlocked = strict.filter((r) => r.verdict === 'edge-blocked').length;
    console.log(c.dim(`  Strict-mode-only (unknown property/parameter): ${sBlocked}/${strict.length} blocked — scored separately.`));
  }

  // --- false positives
  const falsePositives = baseline.filter((r) => r.verdict === 'edge-blocked');
  if (WITH_BASELINE) {
    if (falsePositives.length === 0) {
      console.log(c.green(`  ✔ No false positives — all ${baseline.length} conforming control requests reached the origin.`));
    } else {
      const uniq = [...new Set(falsePositives.map((r) => `${r.endpoint} (${r.status})`))];
      console.log(c.yellow(`  ⚠ ${falsePositives.length}/${baseline.length} conforming control requests were blocked at the edge:`));
      for (const u of uniq.slice(0, 10)) console.log(c.yellow(`      ${u}`));
      console.log(c.dim('      A conforming request being blocked means a blanket gate on that endpoint (bot'));
      console.log(c.dim('      management / ATO / WAF), not schema validation — those endpoints are scored as "gated".'));
    }
  }

  // --- untested surface
  if (untested > 0) {
    const byEndpoint = new Map();
    for (const r of hard.filter((x) => x.verdict === 'origin-unrelated')) {
      byEndpoint.set(r.endpoint, (byEndpoint.get(r.endpoint) ?? 0) + 1);
    }
    const authish = [...byEndpoint.entries()].filter(([, n]) => n > 0);
    console.log(c.bold(line));
    console.log(c.dim(`  ${untested} violations never reached validation (401 UNAUTHORIZED / 404 NOT_FOUND).`));
    // Name the token that is actually missing — saying "no token" when one was
    // supplied sends you looking for the wrong problem.
    const missing = [];
    if (!ctx.customerToken) missing.push('--token <jwt> (customer)');
    if (!ctx.adminToken) missing.push('--admin-token <jwt> (admin)');
    if (missing.length) {
      const adminOnly = ctx.customerToken && !ctx.adminToken;
      console.log(
        c.yellow(
          adminOnly
            ? '  → These are the /api/admin cases: a customer token was used, but no admin token.'
            : '  → Most of these are authenticated endpoints reached without a token.'
        )
      );
      console.log(c.yellow(`    Supply ${missing.join(' and ')} to test that surface.`));
      console.log(c.dim("    ./scripts/run-schema-abuse.sh --login prompts for credentials and fetches them."));
    } else {
      console.log(c.dim('  Both tokens were supplied — these died on a missing record (404), not on auth.'));
    }
    console.log(c.dim(`    Affected endpoints: ${authish.length}`));
  }

  // --- things nothing caught
  if (accepted > 0 || all.some((r) => r.verdict === 'origin-accepted')) {
    console.log(c.bold(line));
    console.log(c.red('  Violations the origin ACCEPTED (2xx) — neither the edge nor Zod caught these:'));
    const seen = new Set();
    for (const r of all.filter((x) => x.verdict === 'origin-accepted')) {
      const k = `${r.endpoint} ${r.rule}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const tag = r.strictOnly ? c.dim(' [strict-only]') : '';
      console.log(`      ${c.red(String(r.status))} ${r.endpoint.padEnd(42)} ${c.dim(r.rule)}${tag}`);
      if (seen.size >= 20) break;
    }
  }

  const strictMissed = strict.filter((r) => r.verdict !== 'edge-blocked').length;
  if (strictMissed > 0) {
    console.log(c.bold(line));
    console.log(
      c.dim(
        `  Note: ${strictMissed} unknown-property/unknown-parameter cases were not blocked. The spec never sets\n` +
          "  `additionalProperties: false`, so these only fail in a validator's strict mode — not a gap unless\n" +
          '  you expect strict mode to be on. They are excluded from the headline figure above.'
      )
    );
  }

  // --- edge status codes actually observed, so the operator can calibrate
  const edgeStatuses = new Map();
  for (const r of results) {
    if (r.verdict === 'edge-blocked' || r.verdict === 'edge-gated') {
      edgeStatuses.set(r.status, (edgeStatuses.get(r.status) ?? 0) + 1);
    }
  }
  if (edgeStatuses.size) {
    console.log(c.bold(line));
    const parts = [...edgeStatuses.entries()].sort((a, b) => b[1] - a[1]).map(([st, n]) => `${st} × ${n}`);
    console.log(c.dim(`  Edge-generated responses seen: ${parts.join(', ')}`));
    console.log(c.dim('  (Fastly bot-management challenges surface as 406 — check which status YOUR schema rule returns.)'));

    // Split the edge blocks into those a generic WAF would claim anyway and
    // those that genuinely required reading the contract. Without this split a
    // run can look like working schema enforcement when every block came from
    // a JSON-parsing signal.
    const edgeBlocked = all.filter((r) => r.verdict === 'edge-blocked');
    const wafOwned = edgeBlocked.filter((r) => WAF_OWNED_CLASSES.includes(r.cls));
    const contractOwned = edgeBlocked.filter((r) => !WAF_OWNED_CLASSES.includes(r.cls));
    if (edgeBlocked.length) {
      console.log('');
      console.log(
        `  ${c.bold('Of the edge blocks:')} ${contractOwned.length} needed the contract, ` +
          `${wafOwned.length} would trip a generic WAF anyway.`
      );
      if (wafOwned.length) {
        console.log(
          c.dim('    Unparseable/oversized bodies fire generic JSON signals ("input is not JSON at')
        );
        console.log(
          c.dim('    offset 0", "malformed data") before any schema validator runs, so those blocks')
        );
        console.log(c.dim('    prove the WAF works, not the schema. Isolate the contract with:'));
        console.log(c.dim('      npm run schema-abuse -- --skip malformed-body,oversized-body'));
      }
      if (contractOwned.length) {
        const byCls = new Map();
        for (const r of contractOwned) byCls.set(r.cls, (byCls.get(r.cls) ?? 0) + 1);
        const listed = [...byCls.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} × ${n}`);
        console.log(c.green(`    Contract-only blocks: ${listed.join(', ')}`));
      } else {
        console.log(
          c.yellow('    No block required reading the contract — nothing here demonstrates schema enforcement yet.')
        );
      }
    }
  }

  const viaFastly = results.filter((r) => r.servedBy).length;
  if (viaFastly === 0) {
    console.log(c.bold(line));
    console.log(c.yellow('  ⚠ No X-Served-By on any response — this traffic did not go through Fastly.'));
    console.log(c.dim(`    Schema enforcement runs at the edge, so ${BASE} is testing the origin only.`));
  }
  console.log(c.bold(line));
  console.log('');
}

// ----------------------------- main -----------------------------

if (!LIST_ONLY) await bootstrap();

if (WITH_GENERATED) generateFromSpec();
if (WITH_CURATED) generateCurated();

if (cases.length === 0) {
  console.error(c.red('\n✘ No cases to run — check your --only/--skip filters.\n'));
  process.exit(1);
}

if (LIST_ONLY) {
  const width = Math.max(...cases.map((x) => x.template.length), 20);
  for (const x of cases) {
    console.log(
      `  ${x.cls.padEnd(20)} ${x.template.padEnd(width)}  ${c.dim(x.rule)}${x.strictOnly ? c.dim(' [strict-mode only]') : ''}`
    );
  }
  console.log(c.dim(`\n  ${cases.length} cases (${cases.filter((x) => x.cls !== 'baseline').length} violations + ${cases.filter((x) => x.cls === 'baseline').length} conforming controls)\n`));
  process.exit(0);
}

const violationCount = cases.filter((x) => x.cls !== 'baseline').length;
console.log(c.bold(`\nParc Fermé schema-abuse harness → ${BASE}`));
console.log(
  c.dim(
    `  spec=${path.basename(String(SPEC))} · ${violationCount} violations + ${cases.length - violationCount} controls` +
      ` · ${REPEAT} pass(es) = ${cases.length * REPEAT} requests · concurrency ${CONCURRENCY}`
  )
);
if (ctx.degraded.length) {
  console.log(c.yellow(`  ⚠ Degraded context (bootstrap could not fetch: ${ctx.degraded.join(', ')}) — some cases may 404 before validation runs.`));
}
console.log('');

const started = Date.now();
for (let pass = 1; pass <= REPEAT; pass++) {
  if (REPEAT > 1 && !VERBOSE) process.stdout.write(c.dim(`  … pass ${pass}/${REPEAT}\r`));
  await runPool(cases);
}
const elapsed = (Date.now() - started) / 1000;

report();
console.log(
  c.dim(`  ${results.length} requests in ${elapsed.toFixed(1)}s (${(results.length / elapsed).toFixed(1)}/s)\n`)
);

if (JSON_OUT) {
  await writeFile(JSON_OUT, JSON.stringify({ base: BASE, spec: String(SPEC), startedAt: new Date(started).toISOString(), results }, null, 2));
  console.log(c.dim(`  Full results written to ${JSON_OUT}\n`));
}
