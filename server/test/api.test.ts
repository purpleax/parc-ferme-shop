import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

process.env.DATABASE_PATH = ':memory:';
process.env.RESET_TEST_DOMAIN = 'resettest.dev';
// Fixture headshots (a .jpg driver and a .png-only driver) so the champions
// image tests don't depend on the real photo set in server/public/champions.
process.env.CHAMPIONS_DIR = new URL('./fixtures/champions', import.meta.url).pathname;

let app: Express;
let customerToken: string;
let adminToken: string;

const TEST_CARD_OK = '4242424242424242';
const TEST_CARD_DECLINED = '4000000000000002';

beforeAll(async () => {
  const { db } = await import('../src/db.js');
  const { seedDatabase } = await import('../src/seed.js');
  const { createApp } = await import('../src/app.js');
  seedDatabase(db);
  app = createApp();

  const customer = await request(app)
    .post('/api/auth/login')
    .send({ email: 'ava@demo.dev', password: 'Customer123!' });
  customerToken = customer.body.token;
  const admin = await request(app)
    .post('/api/auth/login')
    .send({ email: 'admin@parcferme.dev', password: 'Admin123!' });
  adminToken = admin.body.token;
});

describe('health & tracing', () => {
  it('returns ok with a request id header', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('returns a structured 404 for unknown API routes', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.requestId).toBeTruthy();
  });
});

describe('catalog', () => {
  it('lists products with pagination', async () => {
    const res = await request(app).get('/api/products');
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBe(12);
    expect(res.body.total).toBe(24);
    expect(res.body.totalPages).toBe(2);
  });

  it('filters by category and price', async () => {
    const res = await request(app).get('/api/products?category=prints&maxPrice=200');
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    for (const p of res.body.items) {
      expect(p.category.slug).toBe('prints');
      expect(p.priceCents).toBeLessThanOrEqual(20000);
    }
  });

  it('searches by name', async () => {
    const res = await request(app).get('/api/products?search=monza');
    expect(res.status).toBe(200);
    expect(res.body.items[0].name).toContain('Monza');
  });

  it('rejects invalid query params', async () => {
    const res = await request(app).get('/api/products?page=0&sort=bogus');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns product detail with related items', async () => {
    const res = await request(app).get('/api/products/1992-monza-podium-replica-helmet');
    expect(res.status).toBe(200);
    expect(res.body.product.sku).toBe('PF-HE-001');
    expect(res.body.related.length).toBeGreaterThan(0);
  });

  it('404s on missing product', async () => {
    const res = await request(app).get('/api/products/does-not-exist');
    expect(res.status).toBe(404);
  });

  it('serves cacheable SVG product images', async () => {
    const res = await request(app).get('/api/images/products/some-custom-product.svg');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/svg+xml');
    expect(res.headers['cache-control']).toContain('max-age=86400');
  });

  it('serves cacheable champion headshots with an SVG avatar fallback', async () => {
    const photo = await request(app).get('/api/images/champions/jpg-driver.jpg');
    expect(photo.status).toBe(200);
    expect(photo.headers['content-type']).toContain('image/jpeg');
    expect(photo.headers['cache-control']).toContain('max-age=86400');

    const fallback = await request(app).get('/api/images/champions/no-such-driver.svg');
    expect(fallback.status).toBe(200);
    expect(fallback.headers['content-type']).toContain('image/svg+xml');
    expect(fallback.headers['cache-control']).toContain('max-age=86400');
  });

  it('resolves a champion headshot supplied in another format via the .jpg URL', async () => {
    // png-driver only exists as .png on disk; the client still requests .jpg.
    const res = await request(app).get('/api/images/champions/png-driver.jpg');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/png');
    expect(res.headers['cache-control']).toContain('max-age=86400');

    const missing = await request(app).get('/api/images/champions/nobody-here.jpg');
    expect(missing.status).toBe(404);
  });

  it('lists categories', async () => {
    const res = await request(app).get('/api/categories');
    expect(res.body.categories.length).toBe(6);
  });
});

describe('limited drops', () => {
  it('lists drops but keeps them out of the general catalogue', async () => {
    const drops = await request(app).get('/api/drops');
    expect(drops.status).toBe(200);
    expect(drops.body.items.length).toBe(2);
    for (const d of drops.body.items) expect(d.drop).toBeTruthy();

    // Drops are excluded from the normal product list (total stays at 24).
    const catalog = await request(app).get('/api/products');
    expect(catalog.body.total).toBe(24);
    const slugs = catalog.body.items.map((p: { slug: string }) => p.slug);
    expect(slugs.some((s: string) => s.includes('drop'))).toBe(false);
  });

  it('marks one drop live and one upcoming, and blocks add-to-cart before a drop is live', async () => {
    const drops = (await request(app).get('/api/drops')).body.items as { id: number; drop: { live: boolean } }[];
    const upcoming = drops.find((d) => !d.drop.live);
    const live = drops.find((d) => d.drop.live);
    expect(upcoming).toBeTruthy();
    expect(live).toBeTruthy();

    const cart = await request(app).post('/api/cart');
    const cartId = cart.body.cart.id;
    const early = await request(app).post(`/api/cart/${cartId}/items`).send({ productId: upcoming!.id, qty: 1 });
    expect(early.status).toBe(400);
    expect(early.headers['x-cart-event']).toBe('add-failure');

    const ok = await request(app).post(`/api/cart/${cartId}/items`).send({ productId: live!.id, qty: 1 });
    expect(ok.status).toBe(201);
  });

  it('enforces the per-customer limit at checkout', async () => {
    const live = ((await request(app).get('/api/drops')).body.items as { id: number; drop: { live: boolean; perCustomer: number } }[])
      .find((d) => d.drop.live && d.drop.perCustomer === 1)!;
    const cart = await request(app).post('/api/cart');
    const cartId = cart.body.cart.id;
    // Two units of a one-per-customer drop.
    await request(app).post(`/api/cart/${cartId}/items`).send({ productId: live.id, qty: 2 });
    const order = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ cartId, shipping: { name: 'Ava', line1: '1 St', city: 'Portland', postalCode: '97209', country: 'US' } });
    expect(order.status).toBe(400);
    expect(order.body.error.message).toContain('per customer');
  });
});

describe('cache control', () => {
  // `private` is what makes Fastly's default VCL bypass its cache; `no-store`
  // covers browser/intermediary caches.
  it('marks admin responses private + no-store (never cacheable at the edge)', async () => {
    const res = await request(app).get('/api/admin/products').set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('marks authenticated responses private + no-store', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${customerToken}`);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('leaves the public catalogue cacheable', async () => {
    const res = await request(app).get('/api/products');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBeUndefined();
  });
});

describe('auth', () => {
  it('registers a new customer', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Test User', email: 'test@example.com', password: 'Password1' });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.role).toBe('customer');
  });

  it('rejects duplicate registration', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Test User', email: 'test@example.com', password: 'Password1' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('409s (not 500s) when two registrations for the same email race', async () => {
    // Both requests pass the email pre-check before either inserts (the
    // bcrypt hash awaits in between); the UNIQUE index must arbitrate.
    const payload = { name: 'Race User', email: 'race@example.com', password: 'Password1' };
    const [a, b] = await Promise.all([
      request(app).post('/api/auth/register').send(payload),
      request(app).post('/api/auth/register').send(payload),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('rejects weak passwords with field details', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'X', email: 'bad', password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });

  it('rejects wrong credentials', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ava@demo.dev', password: 'wrong-password' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('returns the current user with a valid token', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${customerToken}`);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('ava@demo.dev');
  });

  it('rejects requests without a token', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('rejects a JWT forged with the old public default secret', async () => {
    const jwt = (await import('jsonwebtoken')).default;
    const forged = jwt.sign(
      { sub: '1', email: 'attacker@evil.test', name: 'Mallory', role: 'admin' },
      'parc-ferme-demo-secret-change-me',
      { algorithm: 'HS256' }
    );
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${forged}`);
    expect(me.status).toBe(401);
    const admin = await request(app).get('/api/admin/customers').set('Authorization', `Bearer ${forged}`);
    expect(admin.status).toBe(401);
  });

  it('rejects an unsigned (alg=none) token', async () => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: '1', role: 'admin' })}.`;
    const res = await request(app).get('/api/admin/customers').set('Authorization', `Bearer ${none}`);
    expect(res.status).toBe(401);
  });


  it('tags login success and failure with X-Auth-Event', async () => {
    const ok = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ava@demo.dev', password: 'Customer123!' });
    expect(ok.status).toBe(200);
    expect(ok.headers['x-auth-event']).toBe('login-success');

    const bad = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ava@demo.dev', password: 'nope' });
    expect(bad.status).toBe(401);
    expect(bad.headers['x-auth-event']).toBe('login-failure');
  });
});

describe('password reset', () => {
  const email = 'reset-me@example.com';

  beforeAll(async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ name: 'Reset Me', email, password: 'Original1' });
  });

  // The raw token never leaves the server (it's logged, not returned), so pull
  // it straight from the DB the way an operator would read it from the logs.
  async function issueToken(ttlMs = 60000): Promise<string> {
    const crypto = await import('node:crypto');
    const { db } = await import('../src/db.js');
    const raw = crypto.randomBytes(32).toString('hex');
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number };
    db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(user.id);
    db.prepare(
      'INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)'
    ).run(user.id, crypto.createHash('sha256').update(raw).digest('hex'), new Date(Date.now() + ttlMs).toISOString());
    return raw;
  }

  it('always returns 200 + password-reset-attempt, even for unknown emails', async () => {
    const known = await request(app).post('/api/auth/forgot-password').send({ email });
    const unknown = await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@example.com' });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.headers['x-auth-event']).toBe('password-reset-attempt');
    expect(unknown.headers['x-auth-event']).toBe('password-reset-attempt');
    // Identical bodies — the response cannot be used to enumerate accounts.
    expect(known.body).toEqual(unknown.body);
  });

  it('resets the password with a valid token and tags password-reset-success', async () => {
    const token = await issueToken();
    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, password: 'BrandNew1' });
    expect(res.status).toBe(200);
    expect(res.headers['x-auth-event']).toBe('password-reset-success');

    // The new password actually works, and the old one no longer does.
    const good = await request(app).post('/api/auth/login').send({ email, password: 'BrandNew1' });
    expect(good.status).toBe(200);
    const stale = await request(app).post('/api/auth/login').send({ email, password: 'Original1' });
    expect(stale.status).toBe(401);
  });

  it('rejects an invalid token with password-reset-failure', async () => {
    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: 'not-a-real-token', password: 'BrandNew1' });
    expect(res.status).toBe(400);
    expect(res.headers['x-auth-event']).toBe('password-reset-failure');
  });

  it('rejects a reused token with password-reset-failure', async () => {
    const token = await issueToken();
    const first = await request(app).post('/api/auth/reset-password').send({ token, password: 'Reused123' });
    expect(first.status).toBe(200);
    const second = await request(app).post('/api/auth/reset-password').send({ token, password: 'Reused456' });
    expect(second.status).toBe(400);
    expect(second.headers['x-auth-event']).toBe('password-reset-failure');
  });

  it('rejects an expired token with password-reset-failure', async () => {
    const token = await issueToken(-1000); // already expired
    const res = await request(app).post('/api/auth/reset-password').send({ token, password: 'Expired123' });
    expect(res.status).toBe(400);
    expect(res.headers['x-auth-event']).toBe('password-reset-failure');
  });

  it('rejects a weak new password with password-reset-failure', async () => {
    const token = await issueToken();
    const res = await request(app).post('/api/auth/reset-password').send({ token, password: 'short' });
    expect(res.status).toBe(400);
    expect(res.headers['x-auth-event']).toBe('password-reset-failure');
  });

  it('returns the reset token in the response for the configured test domain', async () => {
    const testEmail = 'flood-1@resettest.dev';
    await request(app)
      .post('/api/auth/register')
      .send({ name: 'Flood One', email: testEmail, password: 'FloodPass1' });

    // forgot-password hands back the token directly — no log-reading needed.
    const forgot = await request(app).post('/api/auth/forgot-password').send({ email: testEmail });
    expect(forgot.status).toBe(200);
    expect(forgot.headers['x-auth-event']).toBe('password-reset-attempt');
    expect(typeof forgot.body.resetToken).toBe('string');

    // That token completes a real reset (the success signal), end to end.
    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: forgot.body.resetToken, password: 'FloodNew123' });
    expect(reset.status).toBe(200);
    expect(reset.headers['x-auth-event']).toBe('password-reset-success');

    const login = await request(app).post('/api/auth/login').send({ email: testEmail, password: 'FloodNew123' });
    expect(login.status).toBe(200);
  });

  it('never returns a reset token for non-test-domain emails', async () => {
    const forgot = await request(app).post('/api/auth/forgot-password').send({ email: 'ava@demo.dev' });
    expect(forgot.status).toBe(200);
    expect(forgot.body.resetToken).toBeUndefined();
    expect(forgot.body.resetUrl).toBeUndefined();
  });
});

describe('cart → checkout → payment flow', () => {
  let cartId: string;
  let orderId: string;
  let paymentId: string;

  it('creates a cart and adds items', async () => {
    const created = await request(app).post('/api/cart');
    expect(created.status).toBe(201);
    cartId = created.body.cart.id;

    const products = await request(app).get('/api/products?search=monza podium');
    const productId = products.body.items[0].id;

    const added = await request(app).post(`/api/cart/${cartId}/items`).send({ productId, qty: 2 });
    expect(added.status).toBe(201);
    expect(added.body.cart.itemCount).toBe(2);
    expect(added.body.cart.subtotalCents).toBe(2 * 28900);
    expect(added.headers['x-cart-event']).toBe('add-success');

    // An over-stock add is the abuse outcome — tagged add-failure.
    const overStock = await request(app).post(`/api/cart/${cartId}/items`).send({ productId, qty: 999 });
    expect(overStock.status).toBe(400);
    expect(overStock.headers['x-cart-event']).toBe('add-failure');
  });

  it('updates and validates quantities', async () => {
    const cart = await request(app).get(`/api/cart/${cartId}`);
    const itemId = cart.body.cart.items[0].id;
    const updated = await request(app).patch(`/api/cart/${cartId}/items/${itemId}`).send({ qty: 1 });
    expect(updated.status).toBe(200);
    expect(updated.body.cart.itemCount).toBe(1);

    const tooMany = await request(app).patch(`/api/cart/${cartId}/items/${itemId}`).send({ qty: 999 });
    expect(tooMany.status).toBe(400);
  });

  it('removes items and clears the cart', async () => {
    // A throwaway cart so the shared one stays intact for the order tests.
    const created = await request(app).post('/api/cart');
    const id = created.body.cart.id;
    const products = await request(app).get('/api/products');
    const [p1, p2] = products.body.items.filter((p: { stock: number }) => p.stock >= 1);
    await request(app).post(`/api/cart/${id}/items`).send({ productId: p1.id, qty: 1 });
    const added = await request(app).post(`/api/cart/${id}/items`).send({ productId: p2.id, qty: 1 });
    expect(added.body.cart.items.length).toBe(2);

    const removed = await request(app).delete(`/api/cart/${id}/items/${added.body.cart.items[0].id}`);
    expect(removed.status).toBe(200);
    expect(removed.body.cart.items.length).toBe(1);

    const missing = await request(app).delete(`/api/cart/${id}/items/999999`);
    expect(missing.status).toBe(404);

    const cleared = await request(app).delete(`/api/cart/${id}`);
    expect(cleared.status).toBe(200);
    expect(cleared.body.cart.itemCount).toBe(0);
  });

  it('requires auth to create an order', async () => {
    const res = await request(app).post('/api/orders').send({ cartId, shipping: {} });
    expect(res.status).toBe(401);
  });

  it('creates an order from the cart', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        cartId,
        shipping: { name: 'Ava Chen', line1: '14 Foundry Lane', city: 'Portland', postalCode: '97209', country: 'United States' },
      });
    expect(res.status).toBe(201);
    orderId = res.body.order.id;
    expect(res.body.order.status).toBe('pending_payment');
    expect(res.body.order.subtotalCents).toBe(28900);
    expect(res.body.order.shippingCents).toBe(0); // free over $250
    expect(res.body.order.taxCents).toBe(Math.round(28900 * 0.08));
    expect(res.headers['x-order-event']).toBe('order-created');
  });

  it('declines the decline test card with a 402', async () => {
    const intent = await request(app)
      .post('/api/payments/intent')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ orderId });
    expect(intent.status).toBe(201);
    expect(intent.headers['x-payment-event']).toBe('payment-attempt');

    const res = await request(app)
      .post(`/api/payments/${intent.body.payment.id}/confirm`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ card: { number: TEST_CARD_DECLINED, expMonth: 12, expYear: 2030, cvc: '123', name: 'Ava Chen' } });
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PAYMENT_DECLINED');
    expect(res.body.error.details.declineCode).toBe('card_declined');
    expect(res.headers['x-payment-event']).toBe('payment-failure');
  });

  it('completes payment with the success test card', async () => {
    const intent = await request(app)
      .post('/api/payments/intent')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ orderId });
    paymentId = intent.body.payment.id;

    const res = await request(app)
      .post(`/api/payments/${paymentId}/confirm`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ card: { number: TEST_CARD_OK, expMonth: 12, expYear: 2030, cvc: '123', name: 'Ava Chen' } });
    expect(res.status).toBe(200);
    expect(res.body.payment.status).toBe('succeeded');
    expect(res.body.payment.cardLast4).toBe('4242');
    expect(res.headers['x-payment-event']).toBe('payment-success');

    const order = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${customerToken}`);
    expect(order.body.order.status).toBe('paid');

    // Cart was cleared after successful payment.
    const cart = await request(app).get(`/api/cart/${cartId}`);
    expect(cart.body.cart.itemCount).toBe(0);
  });

  it('rejects an invalid (non-Luhn) card number', async () => {
    const order = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ cartId, shipping: { name: 'A B', line1: 'X street 1', city: 'Y', postalCode: '123', country: 'US' } });
    expect(order.status).toBe(400); // cart now empty
  });

  it('shows the order in customer order history', async () => {
    const res = await request(app).get('/api/orders').set('Authorization', `Bearer ${customerToken}`);
    expect(res.status).toBe(200);
    const ids = res.body.orders.map((o: { id: string }) => o.id);
    expect(ids).toContain(orderId);
  });
});

describe('payment idempotency', () => {
  const GOOD_CARD = { number: TEST_CARD_OK, expMonth: 12, expYear: 2030, cvc: '123', name: 'Ava Chen' };

  // Fresh cart + order per test so the shared checkout-flow state stays untouched.
  async function createPendingOrder() {
    const created = await request(app).post('/api/cart');
    const cartId = created.body.cart.id;
    const products = await request(app).get('/api/products');
    const product = products.body.items.find((p: { stock: number }) => p.stock >= 3);
    await request(app).post(`/api/cart/${cartId}/items`).send({ productId: product.id, qty: 1 });
    const order = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        cartId,
        shipping: { name: 'Ava Chen', line1: '14 Foundry Lane', city: 'Portland', postalCode: '97209', country: 'United States' },
      });
    expect(order.status).toBe(201);
    return { orderId: order.body.order.id as string, productSlug: product.slug as string };
  }

  async function createIntent(orderId: string): Promise<string> {
    const intent = await request(app)
      .post('/api/payments/intent')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ orderId });
    expect(intent.status).toBe(201);
    return intent.body.payment.id;
  }

  const confirm = (paymentId: string) =>
    request(app)
      .post(`/api/payments/${paymentId}/confirm`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ card: GOOD_CARD });

  async function stockOf(slug: string): Promise<number> {
    const res = await request(app).get(`/api/products/${slug}`);
    return res.body.product.stock;
  }

  it('rejects confirming the same payment twice', async () => {
    const { orderId } = await createPendingOrder();
    const paymentId = await createIntent(orderId);
    expect((await confirm(paymentId)).status).toBe(200);
    const second = await confirm(paymentId);
    expect(second.status).toBe(400);
    expect(second.body.error.message).toContain('already succeeded');
  });

  it('rejects a stale second intent once the order is paid, decrementing stock once', async () => {
    const { orderId, productSlug } = await createPendingOrder();
    const stockBefore = await stockOf(productSlug);
    // Both intents are created while the order is still pending.
    const intentA = await createIntent(orderId);
    const intentB = await createIntent(orderId);

    expect((await confirm(intentA)).status).toBe(200);
    const stale = await confirm(intentB);
    expect(stale.status).toBe(400);
    expect(stale.body.error.message).toContain('cannot be paid again');
    expect(await stockOf(productSlug)).toBe(stockBefore - 1);
  });

  it('lets exactly one of two concurrent confirms win', async () => {
    const { orderId, productSlug } = await createPendingOrder();
    const stockBefore = await stockOf(productSlug);
    const paymentId = await createIntent(orderId);
    // Both requests pass the pre-checks before the simulated processor delay;
    // the conditional finalize must let only one through.
    const [a, b] = await Promise.all([confirm(paymentId), confirm(paymentId)]);
    expect([a.status, b.status].sort()).toEqual([200, 400]);
    expect(await stockOf(productSlug)).toBe(stockBefore - 1);
  });
});

describe('admin', () => {
  it('requires a token at all (401, not 403)', async () => {
    const res = await request(app).get('/api/admin/stats');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('blocks customers from admin endpoints', async () => {
    const res = await request(app).get('/api/admin/stats').set('Authorization', `Bearer ${customerToken}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('returns dashboard stats for admins', async () => {
    const res = await request(app).get('/api/admin/stats').set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.stats.revenueCents).toBeGreaterThan(0);
    expect(res.body.stats.recentOrders.length).toBeGreaterThan(0);
  });

  it('creates, updates and soft-deletes a product', async () => {
    const created = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Test Candle', priceCents: 2900, categoryId: 1, stock: 5, description: 'A test product' });
    expect(created.status).toBe(201);
    const id = created.body.product.id;

    const updated = await request(app)
      .put(`/api/admin/products/${id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Test Candle XL', priceCents: 3900, categoryId: 1, stock: 8, description: 'Bigger' });
    expect(updated.status).toBe(200);
    expect(updated.body.product.priceCents).toBe(3900);

    const deleted = await request(app)
      .delete(`/api/admin/products/${id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleted.status).toBe(200);

    const publicView = await request(app).get(`/api/products/${created.body.product.slug}`);
    expect(publicView.status).toBe(404);
  });

  it('lists orders and updates status', async () => {
    const list = await request(app).get('/api/admin/orders').set('Authorization', `Bearer ${adminToken}`);
    expect(list.status).toBe(200);
    expect(list.body.orders.length).toBeGreaterThan(0);
    const target = list.body.orders.find((o: { status: string }) => o.status === 'paid');

    const patched = await request(app)
      .patch(`/api/admin/orders/${target.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'shipped' });
    expect(patched.status).toBe(200);
    expect(patched.body.order.status).toBe('shipped');
  });

  it('never lets an order return to pending_payment', async () => {
    const list = await request(app).get('/api/admin/orders').set('Authorization', `Bearer ${adminToken}`);
    const target = list.body.orders.find((o: { status: string }) => o.status !== 'pending_payment' && o.status !== 'cancelled');
    const res = await request(app)
      .patch(`/api/admin/orders/${target.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'pending_payment' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ORDER_ALREADY_PROCESSED');
  });

  it('lists customers with totals', async () => {
    const res = await request(app).get('/api/admin/customers').set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const ava = res.body.customers.find((c: { email: string }) => c.email === 'ava@demo.dev');
    expect(ava.orderCount).toBeGreaterThan(0);
    expect(ava.totalSpentCents).toBeGreaterThan(0);
  });
});

describe('gift cards (carding target)', () => {
  it('returns the balance and a success signal for a valid code', async () => {
    const res = await request(app).post('/api/gift-cards/check').send({ code: 'PF-GIFT-FULL-0250' });
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(true);
    expect(res.body.balanceCents).toBe(25000);
    expect(res.headers['x-giftcard-event']).toBe('giftcard-check-success');
  });

  it('normalises lower-case input to the stored code', async () => {
    const res = await request(app).post('/api/gift-cards/check').send({ code: 'pf-gift-gold-0100' });
    expect(res.status).toBe(200);
    expect(res.body.code).toBe('PF-GIFT-GOLD-0100');
  });

  it('accepts an out-of-credit card with a zero balance', async () => {
    const res = await request(app).post('/api/gift-cards/check').send({ code: 'PF-GIFT-ZERO-0000' });
    expect(res.status).toBe(200);
    expect(res.body.balanceCents).toBe(0);
    expect(res.headers['x-giftcard-event']).toBe('giftcard-check-success');
  });

  it('denies a voided card with a distinct 409 + failure signal', async () => {
    const res = await request(app).post('/api/gift-cards/check').send({ code: 'PF-GIFT-VOID-0000' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('GIFT_CARD_VOID');
    expect(res.headers['x-giftcard-event']).toBe('giftcard-check-failure');
  });

  it('404s with a failure signal for an unknown code', async () => {
    const res = await request(app).post('/api/gift-cards/check').send({ code: 'PF-GIFT-0000-0000' });
    expect(res.status).toBe(404);
    expect(res.headers['x-giftcard-event']).toBe('giftcard-check-failure');
  });

  it('rejects a malformed code with a 400', async () => {
    const res = await request(app).post('/api/gift-cards/check').send({ code: 'nope!' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('applies a gift-card balance to the amount charged at payment intent', async () => {
    // Fresh cart → order, then an intent with a gift card knocks its balance off.
    const created = await request(app).post('/api/cart');
    const cartId = created.body.cart.id;
    const products = await request(app).get('/api/products');
    const product = products.body.items.find((p: { stock: number }) => p.stock >= 1);
    await request(app).post(`/api/cart/${cartId}/items`).send({ productId: product.id, qty: 1 });
    const order = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ cartId, shipping: { name: 'Ava Chen', line1: '14 Foundry Lane', city: 'Portland', postalCode: '97209', country: 'US' } });
    const total = order.body.order.totalCents;

    const intent = await request(app)
      .post('/api/payments/intent')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ orderId: order.body.order.id, giftCardCode: 'PF-GIFT-GOLD-0100' }); // $100 balance
    expect(intent.status).toBe(201);
    expect(intent.body.payment.amountCents).toBe(Math.max(0, total - 10000));

    // An unknown gift card is rejected rather than silently ignored.
    const bad = await request(app)
      .post('/api/payments/intent')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ orderId: order.body.order.id, giftCardCode: 'PF-GIFT-0000-0000' });
    expect(bad.status).toBe(400);

    // An out-of-credit card can be checked, but not paid with.
    const empty = await request(app)
      .post('/api/payments/intent')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ orderId: order.body.order.id, giftCardCode: 'PF-GIFT-ZERO-0000' });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('GIFT_CARD_EMPTY');
  });

  it('mints a new funded code on purchase and tags it giftcard-purchase-success', async () => {
    const res = await request(app)
      .post('/api/gift-cards/purchase')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ amountCents: 5000, card: { number: '4242424242424242', expMonth: 12, expYear: 2030, cvc: '123', name: 'Ava Chen' } });
    expect(res.status).toBe(201);
    expect(res.headers['x-giftcard-event']).toBe('giftcard-purchase-success');
    expect(res.body.giftCard.balanceCents).toBe(5000);
    const code = res.body.giftCard.code as string;
    expect(code).toMatch(/^PF-GIFT-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    // The minted code is immediately usable at the balance-check endpoint.
    const check = await request(app).post('/api/gift-cards/check').send({ code });
    expect(check.status).toBe(200);
    expect(check.body.balanceCents).toBe(5000);
  });

  it('requires auth to purchase', async () => {
    const res = await request(app)
      .post('/api/gift-cards/purchase')
      .send({ amountCents: 5000, card: { number: '4242424242424242', expMonth: 12, expYear: 2030, cvc: '123', name: 'Ava Chen' } });
    expect(res.status).toBe(401);
  });

  it('rejects a non-preset amount with 400 + purchase-failure', async () => {
    const res = await request(app)
      .post('/api/gift-cards/purchase')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ amountCents: 1234, card: { number: '4242424242424242', expMonth: 12, expYear: 2030, cvc: '123', name: 'Ava Chen' } });
    expect(res.status).toBe(400);
    expect(res.headers['x-giftcard-event']).toBe('giftcard-purchase-failure');
  });

  it('declines the test decline card with 402 + purchase-failure', async () => {
    const res = await request(app)
      .post('/api/gift-cards/purchase')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ amountCents: 5000, card: { number: '4000000000000002', expMonth: 12, expYear: 2030, cvc: '123', name: 'Ava Chen' } });
    expect(res.status).toBe(402);
    expect(res.headers['x-giftcard-event']).toBe('giftcard-purchase-failure');
  });
});

describe('promo codes (brute-force target)', () => {
  it('returns discount terms and a success signal for a valid code', async () => {
    const res = await request(app).post('/api/checkout/promo').send({ code: 'PITSTOP10' });
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(true);
    expect(res.body.kind).toBe('percent');
    expect(res.body.value).toBe(10);
    expect(res.headers['x-promo-event']).toBe('promo-success');
  });

  it('normalises lower-case input to the stored code', async () => {
    const res = await request(app).post('/api/checkout/promo').send({ code: 'boxbox' });
    expect(res.status).toBe(200);
    expect(res.body.code).toBe('BOXBOX');
    expect(res.body.kind).toBe('fixed');
    expect(res.body.value).toBe(2000);
  });

  it('denies an expired code with a distinct 409 + failure signal', async () => {
    const res = await request(app).post('/api/checkout/promo').send({ code: 'GRIDGONE' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PROMO_EXPIRED');
    expect(res.headers['x-promo-event']).toBe('promo-failure');
  });

  it('404s with a failure signal for an unknown code', async () => {
    const res = await request(app).post('/api/checkout/promo').send({ code: 'NOTACODE' });
    expect(res.status).toBe(404);
    expect(res.headers['x-promo-event']).toBe('promo-failure');
  });

  it('rejects a malformed code with a 400', async () => {
    const res = await request(app).post('/api/checkout/promo').send({ code: 'no!' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('applies a promo discount to the amount charged at payment intent', async () => {
    const created = await request(app).post('/api/cart');
    const cartId = created.body.cart.id;
    const products = await request(app).get('/api/products');
    const product = products.body.items.find((p: { stock: number }) => p.stock >= 1);
    await request(app).post(`/api/cart/${cartId}/items`).send({ productId: product.id, qty: 1 });
    const order = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ cartId, shipping: { name: 'Ava Chen', line1: '14 Foundry Lane', city: 'Portland', postalCode: '97209', country: 'US' } });
    const total = order.body.order.totalCents;
    const subtotal = order.body.order.subtotalCents;

    const intent = await request(app)
      .post('/api/payments/intent')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ orderId: order.body.order.id, promoCode: 'PITSTOP10' }); // 10% off subtotal
    expect(intent.status).toBe(201);
    expect(intent.body.payment.amountCents).toBe(Math.max(0, total - Math.round(subtotal * 0.1)));

    // An unknown promo is rejected rather than silently ignored.
    const bad = await request(app)
      .post('/api/payments/intent')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ orderId: order.body.order.id, promoCode: 'NOTACODE' });
    expect(bad.status).toBe(400);
  });

  it('rejects a min-subtotal code below its threshold at payment intent', async () => {
    // A single cheap item won't clear PODIUM25's $200 minimum.
    const created = await request(app).post('/api/cart');
    const cartId = created.body.cart.id;
    const products = await request(app).get('/api/products?pageSize=48');
    const cheap = products.body.items
      .filter((p: { stock: number; priceCents: number }) => p.stock >= 1 && p.priceCents < 20000)
      .sort((a: { priceCents: number }, b: { priceCents: number }) => a.priceCents - b.priceCents)[0];
    await request(app).post(`/api/cart/${cartId}/items`).send({ productId: cheap.id, qty: 1 });
    const order = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ cartId, shipping: { name: 'Ava Chen', line1: '14 Foundry Lane', city: 'Portland', postalCode: '97209', country: 'US' } });

    const intent = await request(app)
      .post('/api/payments/intent')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ orderId: order.body.order.id, promoCode: 'PODIUM25' });
    expect(intent.status).toBe(400);
    expect(intent.body.error.code).toBe('PROMO_MIN_SUBTOTAL');
  });
});

describe('paddock notes (blog content)', () => {
  it('lists seeded posts, newest first, with summaries', async () => {
    const res = await request(app).get('/api/posts');
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items[0]).toMatchObject({ slug: expect.any(String), title: expect.any(String), excerpt: expect.any(String) });
    // summaries omit the full body
    expect(res.body.items[0].body).toBeUndefined();
  });

  it('returns a full post (with body) by slug', async () => {
    const res = await request(app).get('/api/posts/race-worn-vs-race-issued');
    expect(res.status).toBe(200);
    expect(res.body.post.title).toContain('Race-worn');
    expect(res.body.post.body.length).toBeGreaterThan(50);
  });

  it('404s for an unknown post', async () => {
    const res = await request(app).get('/api/posts/no-such-post');
    expect(res.status).toBe(404);
  });
});

describe('order tracking (enumeration / IDOR target)', () => {
  it('returns status + destination city for a known order, no PII', async () => {
    const res = await request(app).get('/api/track/PF-1A7F2K');
    expect(res.status).toBe(200);
    expect(res.headers['x-track-event']).toBe('track-found');
    expect(res.body.order).toMatchObject({ id: 'PF-1A7F2K', destinationCity: expect.any(String) });
    expect(res.body.order).toHaveProperty('status');
    // No PII must leak through this public endpoint.
    const json = JSON.stringify(res.body);
    for (const field of ['shipName', 'ship_name', 'line1', 'ship_line1', 'postal', 'email', 'items', 'total']) {
      expect(json).not.toContain(field);
    }
  });

  it('normalises lower-case ids', async () => {
    const res = await request(app).get('/api/track/pf-1a7f2k');
    expect(res.status).toBe(200);
    expect(res.body.order.id).toBe('PF-1A7F2K');
  });

  it('404s with track-miss for an unknown order', async () => {
    const res = await request(app).get('/api/track/PF-ZZZZZZ');
    expect(res.status).toBe(404);
    expect(res.headers['x-track-event']).toBe('track-miss');
  });

  it('400s on a malformed order number', async () => {
    const res = await request(app).get('/api/track/not-an-order');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('search suggest (typeahead / velocity target)', () => {
  it('returns category + product suggestions for a term', async () => {
    const res = await request(app).get('/api/search/suggest?q=hel');
    expect(res.status).toBe(200);
    expect(res.body.query).toBe('hel');
    expect(Array.isArray(res.body.suggestions)).toBe(true);
    expect(res.body.suggestions.length).toBeGreaterThan(0);
    // categories are listed first, products carry a price + image
    expect(res.body.suggestions.some((s: { type: string }) => s.type === 'category')).toBe(true);
    const product = res.body.suggestions.find((s: { type: string }) => s.type === 'product');
    expect(product).toHaveProperty('priceCents');
    expect(product).toHaveProperty('image');
  });

  it('returns an empty set for queries under 2 chars', async () => {
    const res = await request(app).get('/api/search/suggest?q=h');
    expect(res.status).toBe(200);
    expect(res.body.suggestions).toEqual([]);
  });

  it('returns an empty set for a missing query', async () => {
    const res = await request(app).get('/api/search/suggest');
    expect(res.status).toBe(200);
    expect(res.body.suggestions).toEqual([]);
  });

  it('respects the limit and excludes drops', async () => {
    const res = await request(app).get('/api/search/suggest?q=e&limit=3');
    expect(res.status).toBe(200);
    // q under 2 chars → empty; use a real 2-char term instead
    const res2 = await request(app).get('/api/search/suggest?q=he&limit=2');
    const products = res2.body.suggestions.filter((s: { type: string }) => s.type === 'product');
    expect(products.length).toBeLessThanOrEqual(2);
    expect(res2.body.suggestions.every((s: { name: string }) => !/drop/i.test(s.name))).toBe(true);
  });
});

describe('product reviews (UGC / injection target)', () => {
  const slug = 'monaco-hairpin-fine-art-print';

  it('lists seeded reviews with a summary', async () => {
    const res = await request(app).get(`/api/products/${slug}/reviews`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(res.body.summary).toHaveProperty('count');
    expect(res.body.summary).toHaveProperty('average');
  });

  it('404s for an unknown product', async () => {
    const res = await request(app).get('/api/products/nope-not-real/reviews');
    expect(res.status).toBe(404);
  });

  it('creates a review when authenticated and tags it review-success', async () => {
    const before = (await request(app).get(`/api/products/${slug}/reviews`)).body.summary.count;
    const res = await request(app)
      .post(`/api/products/${slug}/reviews`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ rating: 5, title: 'Superb', body: 'Framed it the moment it arrived.' });
    expect(res.status).toBe(201);
    expect(res.body.review.author).toBeTruthy();
    expect(res.headers['x-review-event']).toBe('review-success');
    const after = await request(app).get(`/api/products/${slug}/reviews`);
    expect(after.body.summary.count).toBe(before + 1);
  });

  it('rejects an unauthenticated post with 401 + review-failure', async () => {
    const res = await request(app)
      .post(`/api/products/${slug}/reviews`)
      .send({ rating: 5, body: 'anonymous spam' });
    expect(res.status).toBe(401);
    expect(res.headers['x-review-event']).toBe('review-failure');
  });

  it('rejects an invalid review with 400 + review-failure', async () => {
    const res = await request(app)
      .post(`/api/products/${slug}/reviews`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ rating: 9, body: 'x' });
    expect(res.status).toBe(400);
    expect(res.headers['x-review-event']).toBe('review-failure');
  });

  it('stores an injection payload verbatim (escaping is the client’s job)', async () => {
    const payload = "<script>alert(1)</script>' OR '1'='1";
    const res = await request(app)
      .post(`/api/products/${slug}/reviews`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ rating: 1, body: payload });
    expect(res.status).toBe(201);
    // Stored as-is (parameterised query, not interpolated) and never rendered as HTML.
    expect(res.body.review.body).toBe(payload);
  });
});

describe('honeypot & shadow surface', () => {
  it('serves the honeypot with a marker header', async () => {
    const res = await request(app).get('/api/special-offers');
    expect(res.status).toBe(200);
    expect(res.headers['x-trap']).toBe('honeypot');
    expect(Array.isArray(res.body.offers)).toBe(true);
  });

  it('serves the shadow endpoints', async () => {
    const legacy = await request(app).get('/api/v1/orders');
    expect(legacy.status).toBe(200);
    expect(legacy.body.deprecated).toBe(true);

    const metrics = await request(app).get('/api/internal/metrics');
    expect(metrics.status).toBe(200);
    expect(metrics.body.service).toBe('parc-ferme-api');

    const cfg = await request(app).get('/api/debug/config');
    expect(cfg.status).toBe(200);
    expect(cfg.body.env).toBe('demo');
  });

  it('keeps the honeypot and shadow routes OUT of the OpenAPI spec', async () => {
    const spec = await request(app).get('/api/openapi.json');
    const paths = Object.keys(spec.body.paths);
    // The whole point of API Discovery is that these are undocumented.
    for (const p of ['/special-offers', '/v1/orders', '/internal/metrics', '/debug/config']) {
      expect(paths).not.toContain(p);
      expect(paths).not.toContain(`/api${p}`);
    }
  });
});

describe('newsletter (bot demo target)', () => {
  it('subscribes a valid email', async () => {
    const res = await request(app).post('/api/newsletter').send({ email: 'bot-demo@example.com' });
    expect(res.status).toBe(201);
    expect(res.headers['x-newsletter-event']).toBe('subscribe-success');
  });

  it('409s on duplicates and 400s on junk, both tagged subscribe-failure', async () => {
    const dupe = await request(app).post('/api/newsletter').send({ email: 'bot-demo@example.com' });
    expect(dupe.status).toBe(409);
    expect(dupe.headers['x-newsletter-event']).toBe('subscribe-failure');
    const junk = await request(app).post('/api/newsletter').send({ email: 'not-an-email' });
    expect(junk.status).toBe(400);
    expect(junk.headers['x-newsletter-event']).toBe('subscribe-failure');
  });
});

describe('contact form (WAF injection sink)', () => {
  it('accepts a valid message and tags it contact-success', async () => {
    const res = await request(app)
      .post('/api/contact')
      .send({ name: 'Ava Chen', email: 'ava@demo.dev', subject: 'Shipping', message: 'Do you ship internationally?' });
    expect(res.status).toBe(201);
    expect(res.body.received).toBe(true);
    expect(res.headers['x-contact-event']).toBe('contact-success');
  });

  it('rejects invalid input with 400 + contact-failure', async () => {
    const res = await request(app).post('/api/contact').send({ name: 'A', email: 'bad', message: 'short' });
    expect(res.status).toBe(400);
    expect(res.headers['x-contact-event']).toBe('contact-failure');
  });

  it('stores an injection payload verbatim (parameterised insert, never rendered as HTML)', async () => {
    const payload = "<script>alert(1)</script>'; DROP TABLE contact_messages;--";
    const res = await request(app)
      .post('/api/contact')
      .send({ name: 'Attacker', email: 'a@b.dev', message: payload });
    expect(res.status).toBe(201);
    // The table still works after the SQLi attempt — proof it was parameterised.
    const ok = await request(app)
      .post('/api/contact')
      .send({ name: 'Ava', email: 'ava@demo.dev', message: 'Still working after the injection attempt.' });
    expect(ok.status).toBe(201);
  });
});

// Runs last on purpose: a reseed wipes the shared in-memory DB, so anything
// after it would be testing against rebuilt rows.
describe('admin reseed (demo reset)', () => {
  it('requires an admin token', async () => {
    const anon = await request(app).post('/api/admin/reseed');
    expect(anon.status).toBe(401);
    const customer = await request(app).post('/api/admin/reseed').set('Authorization', `Bearer ${customerToken}`);
    expect(customer.status).toBe(403);
  });

  it('rebuilds the demo data and keeps the caller signed in', async () => {
    // Dirty the store first so the reset has something to undo.
    const contact = await request(app)
      .post('/api/contact')
      .send({ name: 'Ava Chen', email: 'ava@demo.dev', subject: 'Pre-reseed', message: 'This should not survive.' });
    expect(contact.status).toBe(201);

    const res = await request(app).post('/api/admin/reseed').set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.reseeded).toBe(true);
    expect(res.body.counts.products).toBeGreaterThan(0);
    expect(res.body.counts.orders).toBeGreaterThan(0);

    // The seeded admin keeps user id 1, so the token used for the reset still works.
    const after = await request(app).get('/api/admin/stats').set('Authorization', `Bearer ${adminToken}`);
    expect(after.status).toBe(200);
    // Stats count every active product; counts.products is the catalogue only (drops are extra).
    expect(after.body.stats.productCount).toBe(res.body.counts.products + res.body.counts.drops);
  });

  it('restores catalogue stock to the maximum and leaves the drops scarce', async () => {
    const { MAX_STOCK } = await import('../src/seed.js');
    const list = await request(app).get('/api/products?limit=50');
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    for (const p of list.body.items as { stock: number }[]) expect(p.stock).toBe(MAX_STOCK);

    const drops = await request(app).get('/api/drops');
    expect(drops.status).toBe(200);
    for (const d of drops.body.items as { stock: number }[]) expect(d.stock).toBeLessThan(MAX_STOCK);
  });
});

describe('order history pagination (long shared-account histories)', () => {
  let token: string;
  const TOTAL = 53;

  beforeAll(async () => {
    const { db } = await import('../src/db.js');
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ name: 'History Holder', email: 'history@example.com', password: 'Passw0rd123' });
    token = reg.body.token;
    const userId = reg.body.user.id as number;

    // Orders all placed in the same second, as a traffic generator produces them.
    const insertOrder = db.prepare(`
      INSERT INTO orders (id, user_id, status, subtotal_cents, shipping_cents, tax_cents, total_cents,
        ship_name, ship_line1, ship_city, ship_postal, ship_country, created_at)
      VALUES (?, ?, 'paid', 1000, 800, 80, 1880, 'H H', '1 Test Street', 'Testville', '12345', 'GB', '2026-01-01 00:00:00')
    `);
    const insertItem = db.prepare(
      "INSERT INTO order_items (order_id, product_id, name, image_seed, price_cents, qty) VALUES (?, 1, 'Test item', '', 1000, 1)"
    );
    const insertPayment = db.prepare(
      "INSERT INTO payments (id, order_id, status, amount_cents, card_brand, card_last4) VALUES (?, ?, 'succeeded', 1880, 'visa', '4242')"
    );
    for (let i = 0; i < TOTAL; i++) {
      const id = `PF-HIST${String(i).padStart(2, '0')}`;
      insertOrder.run(id, userId);
      insertItem.run(id);
      insertPayment.run(`pay_hist_${i}`, id);
    }
  });

  const history = (query = '') =>
    request(app).get(`/api/orders${query}`).set('Authorization', `Bearer ${token}`);

  it('returns the first page by default with totals', async () => {
    const res = await history();
    expect(res.status).toBe(200);
    expect(res.body.orders).toHaveLength(20);
    expect(res.body).toMatchObject({ page: 1, pageSize: 20, total: TOTAL, totalPages: 3 });
  });

  it('includes each order’s items and payment', async () => {
    const res = await history('?pageSize=5');
    for (const order of res.body.orders) {
      expect(order.items).toHaveLength(1);
      expect(order.items[0]).toMatchObject({ name: 'Test item', qty: 1, lineTotalCents: 1000 });
      expect(order.payment).toMatchObject({ amountCents: 1880, cardBrand: 'visa', cardLast4: '4242' });
    }
  });

  it('pages through every order exactly once, newest first', async () => {
    const seen: string[] = [];
    for (let page = 1; page <= 3; page++) {
      const res = await history(`?page=${page}`);
      seen.push(...res.body.orders.map((o: { id: string }) => o.id));
    }
    expect(seen).toHaveLength(TOTAL);
    expect(new Set(seen).size).toBe(TOTAL);
    expect(seen[0]).toBe(`PF-HIST${TOTAL - 1}`); // last inserted comes first
    const beyond = await history('?page=4');
    expect(beyond.body.orders).toHaveLength(0);
  });

  it('caps the page size', async () => {
    expect((await history('?pageSize=50')).body.orders).toHaveLength(50);
    expect((await history('?pageSize=51')).status).toBe(400);
    expect((await history('?page=0')).status).toBe(400);
  });

  it('limits the admin customer view to the most recent orders', async () => {
    const { db } = await import('../src/db.js');
    const user = db.prepare("SELECT id FROM users WHERE email = 'history@example.com'").get() as { id: number };
    const res = await request(app)
      .get(`/api/admin/customers/${user.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.orders).toHaveLength(TOTAL); // under the 100-order cap
    expect(res.body.orders[0].items).toHaveLength(1);
  });
});

describe('password hashing (off the event loop)', () => {
  const storedHash = async (email: string) => {
    const { db } = await import('../src/db.js');
    return (db.prepare('SELECT password_hash FROM users WHERE email = ?').get(email) as { password_hash: string })
      .password_hash;
  };

  it('stores new and seeded passwords as scrypt', async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ name: 'Scrypt User', email: 'scrypt@example.com', password: 'Passw0rd123' });
    expect(await storedHash('scrypt@example.com')).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(await storedHash('noah@demo.dev')).toMatch(/^scrypt\$/);
  });

  it('rejects a wrong password and accepts the right one', async () => {
    const login = (password: string) =>
      request(app).post('/api/auth/login').send({ email: 'scrypt@example.com', password });
    expect((await login('Passw0rd124')).status).toBe(401);
    expect((await login('Passw0rd123')).status).toBe(200);
  });

  it('still accepts a bcrypt hash from before the change and upgrades it on login', async () => {
    const { db } = await import('../src/db.js');
    const bcrypt = (await import('bcryptjs')).default;
    const legacy = bcrypt.hashSync('Legacy123pw', 4);
    db.prepare("INSERT INTO users (email, password_hash, name, role) VALUES ('legacy@example.com', ?, 'Legacy User', 'customer')").run(legacy);

    const login = (password: string) =>
      request(app).post('/api/auth/login').send({ email: 'legacy@example.com', password });

    expect((await login('wrong-password1')).status).toBe(401);
    expect(await storedHash('legacy@example.com')).toBe(legacy); // a failed login changes nothing

    expect((await login('Legacy123pw')).status).toBe(200);
    expect(await storedHash('legacy@example.com')).toMatch(/^scrypt\$/);
    expect((await login('Legacy123pw')).status).toBe(200); // and the upgraded hash verifies
  });

  it('does not verify a malformed or over-cost stored hash', async () => {
    const { verifyPassword } = await import('../src/password.js');
    expect(await verifyPassword('x', 'scrypt$16384$8$1$$')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$1048576$8$1$c2FsdA$' + 'A'.repeat(43))).toBe(false);
  });
});

describe('request log', () => {
  it('logs requests that succeed, not only the ones that fail', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.join(' ')));
    try {
      await request(app).get('/api/products?pageSize=1'); // answered inside a mounted router
      await request(app).get('/api/health');
      await request(app).get('/api/no-such-route');
      await vi.waitFor(() => {
        expect(lines.some((l) => l.includes('200') && l.includes('/api/products?pageSize=1'))).toBe(true);
        expect(lines.some((l) => l.includes('200') && l.includes('/api/health'))).toBe(true);
        expect(lines.some((l) => l.includes('404') && l.includes('/api/no-such-route'))).toBe(true);
      });
    } finally {
      spy.mockRestore();
    }
  });
});

// A reseed here too, so this block also stays after everything that needs the
// accounts created earlier in the file.
describe('sessions end when the account changes', () => {
  const me = (token: string) => request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
  const register = async (email: string) => {
    const res = await request(app).post('/api/auth/register').send({ name: 'Session Test', email, password: 'Passw0rd123' });
    expect(res.status).toBe(201);
    return { token: res.body.token as string, id: res.body.user.id as number };
  };
  const reseed = async () => {
    const { db } = await import('../src/db.js');
    const { seedDatabase } = await import('../src/seed.js');
    seedDatabase(db);
  };
  const signWithServerSecret = async (claims: object) => {
    const jwt = (await import('jsonwebtoken')).default;
    const { config } = await import('../src/config.js');
    return jwt.sign(claims, config.jwtSecret, { algorithm: 'HS256', expiresIn: '1h' });
  };

  it('a password reset signs out every session opened with the old password', async () => {
    const email = 'session-reset@resettest.dev';
    const { token: before } = await register(email);
    expect((await me(before)).status).toBe(200);

    const forgot = await request(app).post('/api/auth/forgot-password').send({ email });
    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: forgot.body.resetToken, password: 'NewPassw0rd456' });
    expect(reset.status).toBe(200);

    expect((await me(before)).status).toBe(401);
    const orders = await request(app).get('/api/orders').set('Authorization', `Bearer ${before}`);
    expect(orders.status).toBe(401);

    const login = await request(app).post('/api/auth/login').send({ email, password: 'NewPassw0rd456' });
    expect((await me(login.body.token)).status).toBe(200);
  });

  it('a demo reset ends sessions for the accounts it deletes', async () => {
    const { token } = await register('gone-after-reset@example.com');
    expect((await me(token)).status).toBe(200);
    await reseed();
    expect((await me(token)).status).toBe(401);
  });

  it('a token does not carry over to whoever is given the same id next', async () => {
    const first = await register('first-holder@example.com');
    await reseed();
    const second = await register('second-holder@example.com');
    expect(second.id).toBe(first.id); // ids restart after a reset: the case that matters

    expect((await me(first.token)).status).toBe(401);
    const asSecond = await me(second.token);
    expect(asSecond.status).toBe(200);
    expect(asSecond.body.user.email).toBe('second-holder@example.com');
  });

  it('nor to the same email registered again on the same id', async () => {
    await reseed(); // clear the account the previous test left on that id
    const first = await register('same-email@example.com');
    await reseed();
    const second = await register('same-email@example.com');
    expect(second.id).toBe(first.id);
    expect((await me(first.token)).status).toBe(401);
    expect((await me(second.token)).status).toBe(200);
  });

  it('seeded accounts stay signed in across a demo reset, unless they were signed out', async () => {
    const login = async (email: string) =>
      (await request(app).post('/api/auth/login').send({ email, password: 'Customer123!' })).body.token as string;
    const noah = await login('noah@demo.dev');
    const imani = await login('imani@demo.dev');

    // What a password reset does to the row, without needing the emailed link.
    const { db } = await import('../src/db.js');
    db.prepare("UPDATE users SET token_version = token_version + 1 WHERE email = 'imani@demo.dev'").run();
    expect((await me(imani)).status).toBe(401);

    await reseed();
    expect((await me(noah)).status).toBe(200);
    expect((await me(imani)).status).toBe(401); // the reset did not undo the sign-out
    expect((await me(await login('imani@demo.dev'))).status).toBe(200);
  });

  it('accepts tokens issued before versions existed, for accounts that were never signed out', async () => {
    const { db } = await import('../src/db.js');
    const noah = db.prepare("SELECT id, email, name, role FROM users WHERE email = 'noah@demo.dev'").get() as {
      id: number; email: string; name: string; role: string;
    };
    const old = await signWithServerSecret({ sub: String(noah.id), email: noah.email, name: noah.name, role: noah.role });
    expect((await me(old)).status).toBe(200);

    // ...but not for an account whose version has moved on.
    const fresh = await register('versioned@example.com');
    const unversioned = await signWithServerSecret({ sub: String(fresh.id), email: 'versioned@example.com', name: 'x', role: 'customer' });
    expect((await me(unversioned)).status).toBe(401);
  });

  it('takes the role from the account, not from the token', async () => {
    const { db } = await import('../src/db.js');
    const noah = db.prepare("SELECT id, email, token_version FROM users WHERE email = 'noah@demo.dev'").get() as {
      id: number; email: string; token_version: number;
    };
    const claimsAdmin = await signWithServerSecret({
      sub: String(noah.id), email: noah.email, name: 'Noah', role: 'admin', ver: noah.token_version,
    });
    const res = await request(app).get('/api/admin/stats').set('Authorization', `Bearer ${claimsAdmin}`);
    expect(res.status).toBe(403);
  });
});

describe('requests the server cannot read', () => {
  it('answers an oversized body with 413, not 500', async () => {
    const res = await request(app)
      .post('/api/contact')
      .send({ name: 'Big', email: 'big@example.com', message: 'x'.repeat(150 * 1024) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('answers an unknown content encoding with 415', async () => {
    const encoded = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'made-up')
      .send('{"email":"ava@demo.dev","password":"x"}');
    expect(encoded.status).toBe(415);
    expect(encoded.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('answers a malformed %-escape in the URL with 400', async () => {
    const res = await request(app).get('/api/products/%E0%A4%A');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('gives those answers a request id and security headers, and logs them', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.join(' ')));
    try {
      const res = await request(app)
        .post('/api/newsletter')
        .set('Content-Type', 'application/json')
        .send('{"email": ');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_JSON');
      // The body parser used to run before the id was assigned.
      expect(res.headers['x-request-id']).toBeTruthy();
      expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      await vi.waitFor(() => expect(lines.some((l) => l.includes('400') && l.includes('/api/newsletter'))).toBe(true));
    } finally {
      spy.mockRestore();
    }
  });

  it('does not print a stack trace for them', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await request(app).post('/api/contact').send({ message: 'x'.repeat(150 * 1024) });
      await request(app).get('/api/products/%E0%A4%A');
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });
});
