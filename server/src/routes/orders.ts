import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { ApiError, badRequest, forbidden, notFound, paymentDeclined } from '../errors.js';
import { asyncHandler, parse, requireAuth } from '../middleware.js';
import { imageUrl, orderId } from './helpers.js';
import { PROMO_CODE_REGEX, promoDiscountCents, type PromoRow } from './checkout.js';
import type { AuthUser } from '../types.js';
import type { Response } from 'express';

export const ordersRouter = Router();
export const paymentsRouter = Router();

ordersRouter.use(requireAuth);
paymentsRouter.use(requireAuth);

const FREE_SHIPPING_THRESHOLD = 25000;
const SHIPPING_CENTS = 800;
const TAX_RATE = 0.08;

// ---------- Orders ----------

const createOrderSchema = z.object({
  cartId: z.string().uuid(),
  shipping: z.object({
    name: z.string().trim().min(2).max(80),
    line1: z.string().trim().min(3).max(120),
    line2: z.string().trim().max(120).optional(),
    city: z.string().trim().min(2).max(80),
    postalCode: z.string().trim().min(3).max(12),
    country: z.string().trim().min(2).max(60),
  }),
});

interface OrderRow {
  id: string;
  user_id: number;
  cart_id: string | null;
  status: string;
  subtotal_cents: number;
  shipping_cents: number;
  tax_cents: number;
  total_cents: number;
  ship_name: string;
  ship_line1: string;
  ship_line2: string | null;
  ship_city: string;
  ship_postal: string;
  ship_country: string;
  created_at: string;
}

interface OrderItemRow {
  id: number;
  order_id: string;
  product_id: number;
  name: string;
  image_seed: string;
  price_cents: number;
  qty: number;
}

interface PaymentRow {
  id: string;
  order_id: string;
  amount_cents: number;
  card_brand: string | null;
  card_last4: string | null;
}

function mapOrderBase(row: OrderRow) {
  return {
    id: row.id,
    status: row.status,
    subtotalCents: row.subtotal_cents,
    shippingCents: row.shipping_cents,
    taxCents: row.tax_cents,
    totalCents: row.total_cents,
    shipping: {
      name: row.ship_name,
      line1: row.ship_line1,
      line2: row.ship_line2,
      city: row.ship_city,
      postalCode: row.ship_postal,
      country: row.ship_country,
    },
    createdAt: row.created_at,
  };
}

function withDetails(row: OrderRow, items: OrderItemRow[], payment: PaymentRow | undefined) {
  return {
    ...mapOrderBase(row),
    items: items.map((i) => ({
      id: i.id,
      productId: i.product_id,
      name: i.name,
      image: i.image_seed ? imageUrl(i.image_seed) : null,
      priceCents: i.price_cents,
      qty: i.qty,
      lineTotalCents: i.price_cents * i.qty,
    })),
    payment: payment
      ? { id: payment.id, amountCents: payment.amount_cents, cardBrand: payment.card_brand, cardLast4: payment.card_last4 }
      : null,
  };
}

export function mapOrder(row: OrderRow, opts: { includeItems?: boolean } = {}) {
  if (!opts.includeItems) return mapOrderBase(row);
  const items = db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id')
    .all(row.id) as OrderItemRow[];
  const payment = db
    .prepare("SELECT * FROM payments WHERE order_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1")
    .get(row.id) as PaymentRow | undefined;
  return withDetails(row, items, payment);
}

// Maps a page of orders with their items and successful payment in two queries
// for the whole page. Calling mapOrder() per row costs two queries per order,
// which made an account with a long history tie up the (single-threaded,
// synchronous) database for seconds per request. Callers must bound `rows`.
export function mapOrdersWithDetails(rows: OrderRow[]) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const marks = ids.map(() => '?').join(', ');
  const items = db
    .prepare(`SELECT * FROM order_items WHERE order_id IN (${marks}) ORDER BY id`)
    .all(...ids) as OrderItemRow[];
  const payments = db
    .prepare(
      `SELECT id, order_id, amount_cents, card_brand, card_last4 FROM payments
       WHERE order_id IN (${marks}) AND status = 'succeeded' ORDER BY created_at DESC`
    )
    .all(...ids) as PaymentRow[];

  const itemsByOrder = new Map<string, OrderItemRow[]>();
  for (const item of items) {
    const list = itemsByOrder.get(item.order_id);
    if (list) list.push(item);
    else itemsByOrder.set(item.order_id, [item]);
  }
  // Newest first, so the first payment seen per order is the one to show.
  const paymentByOrder = new Map<string, PaymentRow>();
  for (const payment of payments) {
    if (!paymentByOrder.has(payment.order_id)) paymentByOrder.set(payment.order_id, payment);
  }
  return rows.map((row) => withDetails(row, itemsByOrder.get(row.id) ?? [], paymentByOrder.get(row.id)));
}

// Origin-set outcome signal for order creation (checkout), for Fastly rules
// targeting order fraud / scalping. Mirrors X-Auth-Event / X-Payment-Event.
function orderEvent(res: Response, event: string) {
  res.setHeader('X-Order-Event', event);
}

ordersRouter.post('/', (req, res) => {
  try {
  const user = req.user as AuthUser;
  const body = parse(createOrderSchema, req.body);

  const items = db
    .prepare(`
      SELECT ci.product_id, ci.qty, p.name, p.slug, p.price_cents, p.stock, p.active, p.drop_at, p.drop_per_customer
      FROM cart_items ci JOIN products p ON p.id = ci.product_id
      WHERE ci.cart_id = ?
    `)
    .all(body.cartId) as {
      product_id: number; qty: number; name: string; slug: string; price_cents: number;
      stock: number; active: number; drop_at: string | null; drop_per_customer: number | null;
    }[];

  if (!db.prepare('SELECT id FROM carts WHERE id = ?').get(body.cartId)) throw notFound('Cart');
  if (items.length === 0) throw badRequest('Your cart is empty');
  for (const item of items) {
    if (!item.active) throw badRequest(`"${item.name}" is no longer available`);
    if (item.qty > item.stock) {
      throw badRequest(`Only ${item.stock} of "${item.name}" left in stock`);
    }
    if (item.drop_at && new Date(item.drop_at).getTime() > Date.now()) {
      throw badRequest(`"${item.name}" has not dropped yet`);
    }
    // Per-customer drop limit (anti-scalping): count this user's prior units of
    // the product across all non-cancelled orders, plus what's in this order.
    if (item.drop_per_customer != null) {
      const already = (db.prepare(`
        SELECT COALESCE(SUM(oi.qty), 0) AS n FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        WHERE o.user_id = ? AND oi.product_id = ? AND o.status != 'cancelled'
      `).get(user.id, item.product_id) as { n: number }).n;
      if (already + item.qty > item.drop_per_customer) {
        throw badRequest(`Limited to ${item.drop_per_customer} of "${item.name}" per customer`);
      }
    }
  }

  const subtotal = items.reduce((s, i) => s + i.price_cents * i.qty, 0);
  const shipping = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_CENTS;
  const tax = Math.round(subtotal * TAX_RATE);
  const total = subtotal + shipping + tax;
  // PF-XXXXXX is short enough to collide eventually; retry instead of letting
  // the primary key turn a collision into a 500. (Sync code — no TOCTOU.)
  let id = orderId();
  while (db.prepare('SELECT 1 FROM orders WHERE id = ?').get(id)) id = orderId();

  const create = db.transaction(() => {
    db.prepare(`
      INSERT INTO orders (id, user_id, cart_id, status, subtotal_cents, shipping_cents, tax_cents, total_cents,
        ship_name, ship_line1, ship_line2, ship_city, ship_postal, ship_country)
      VALUES (?, ?, ?, 'pending_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, user.id, body.cartId, subtotal, shipping, tax, total,
      body.shipping.name, body.shipping.line1, body.shipping.line2 ?? null,
      body.shipping.city, body.shipping.postalCode, body.shipping.country
    );
    const insertItem = db.prepare(
      'INSERT INTO order_items (order_id, product_id, name, image_seed, price_cents, qty) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const i of items) insertItem.run(id, i.product_id, i.name, i.slug, i.price_cents, i.qty);
  });
  create();

  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as OrderRow;
  orderEvent(res, 'order-created');
  res.status(201).json({ order: mapOrder(row, { includeItems: true }) });
  } catch (err) {
    orderEvent(res, 'order-failed');
    throw err;
  }
});

// Order history is paginated. The seeded demo accounts are shared by every
// traffic generator, so their histories grow without limit between resets;
// returning all of it made each call slower as the demo ran.
export const ORDER_PAGE_DEFAULT = 20;
export const ORDER_PAGE_MAX = 50;

const orderHistorySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(ORDER_PAGE_MAX).default(ORDER_PAGE_DEFAULT),
});

ordersRouter.get('/', (req, res) => {
  const user = req.user as AuthUser;
  const q = parse(orderHistorySchema, req.query);
  const total = (
    db.prepare('SELECT COUNT(*) AS n FROM orders WHERE user_id = ?').get(user.id) as { n: number }
  ).n;
  // rowid breaks ties between orders placed in the same second, so pages are stable.
  const rows = db
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?')
    .all(user.id, q.pageSize, (q.page - 1) * q.pageSize) as OrderRow[];
  res.json({
    orders: mapOrdersWithDetails(rows),
    page: q.page,
    pageSize: q.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
  });
});

ordersRouter.get('/:id', (req, res) => {
  const user = req.user as AuthUser;
  const id = parse(z.string().min(4).max(20), req.params.id);
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as OrderRow | undefined;
  if (!row) throw notFound('Order');
  if (row.user_id !== user.id && user.role !== 'admin') throw forbidden();
  res.json({ order: mapOrder(row, { includeItems: true }) });
});

// ---------- Mock payments ----------
// Card data is validated, used to derive brand + last4, and immediately discarded.
// Test cards: 4242424242424242 succeeds, 4000000000000002 declines,
// 4000000000009995 fails with insufficient_funds.

const intentSchema = z.object({
  orderId: z.string().min(4).max(20),
  // Promo code (optional): a valid, active code takes its discount off the
  // amount charged. Applied before any gift card, so the card pays the balance.
  promoCode: z.string().trim().toUpperCase().regex(PROMO_CODE_REGEX).optional(),
  // Mock gift card (optional): a valid code knocks its made-up balance off the
  // amount charged. No balance decrement, no ledger — reusable on purpose.
  giftCardCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{6,24}$/).optional(),
});

const confirmSchema = z.object({
  card: z.object({
    number: z
      .string()
      .transform((s) => s.replace(/[\s-]/g, ''))
      .pipe(z.string().regex(/^\d{13,19}$/, 'Card number must be 13–19 digits')),
    expMonth: z.number().int().min(1).max(12),
    expYear: z.number().int().min(2000).max(2099),
    cvc: z.string().regex(/^\d{3,4}$/, 'CVC must be 3–4 digits'),
    name: z.string().trim().min(2).max(80),
  }),
});

export function luhnValid(number: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = number.length - 1; i >= 0; i--) {
    let digit = Number(number[i]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

export const cardBrand = (number: string) =>
  number.startsWith('4') ? 'visa' : number.startsWith('5') ? 'mastercard' : number.startsWith('3') ? 'amex' : 'card';

// Mock decline codes for the test cards, shared by payment confirm and gift-card
// purchase. Returns null for an approved card.
export function cardDeclineCode(number: string): string | null {
  if (number === '4000000000000002') return 'card_declined';
  if (number === '4000000000009995') return 'insufficient_funds';
  return null;
}

// Origin-set signal for Fastly NGWAF card-testing (CC-VAL) templated rules,
// mirroring the X-Auth-Event convention: `payment-attempt` when a payment is
// started (intent), `payment-success`/`payment-failure` on its confirmation.
// A stream of failures from one source with a rare success is the card-testing
// shape these rules watch for.
function paymentEvent(res: Response, event: string) {
  res.setHeader('X-Payment-Event', event);
}

paymentsRouter.post('/intent', (req, res) => {
  paymentEvent(res, 'payment-attempt');
  const user = req.user as AuthUser;
  const body = parse(intentSchema, req.body);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(body.orderId) as OrderRow | undefined;
  if (!order) throw notFound('Order');
  if (order.user_id !== user.id) throw forbidden();
  if (order.status !== 'pending_payment') {
    throw badRequest(`Order is ${order.status} and cannot be paid again`);
  }

  // Discounts stack onto amountDue in order: promo first (a discount on the
  // goods), then any gift card (which pays the remaining balance). Neither is
  // decremented — the total credit is simply (order total − amount charged),
  // derivable everywhere.
  let amountDue = order.total_cents;

  // Promo code: take its discount (computed against the order subtotal) off the
  // amount charged. Below a min-subtotal code's threshold it's rejected.
  if (body.promoCode) {
    const promo = db
      .prepare('SELECT code, kind, value, min_subtotal_cents, active FROM promo_codes WHERE code = ?')
      .get(body.promoCode) as PromoRow | undefined;
    if (!promo || !promo.active) throw badRequest('Invalid promo code');
    if (order.subtotal_cents < promo.min_subtotal_cents) {
      throw new ApiError(
        400,
        'PROMO_MIN_SUBTOTAL',
        `This code requires a subtotal of at least $${(promo.min_subtotal_cents / 100).toFixed(2)}`
      );
    }
    amountDue = Math.max(0, amountDue - promoDiscountCents(promo, order.subtotal_cents));
  }

  // Mock gift card: subtract its made-up balance from the (post-promo) amount.
  if (body.giftCardCode) {
    const card = db
      .prepare('SELECT balance_cents, active FROM gift_cards WHERE code = ?')
      .get(body.giftCardCode) as { balance_cents: number; active: number } | undefined;
    if (!card || !card.active) throw badRequest('Invalid gift card');
    // A valid-but-empty card can be checked for its balance, but not paid with —
    // the gift-card analogue of an insufficient-funds card.
    if (card.balance_cents <= 0) {
      throw new ApiError(400, 'GIFT_CARD_EMPTY', 'This gift card has no balance remaining');
    }
    amountDue = Math.max(0, amountDue - card.balance_cents);
  }

  const id = `pay_${crypto.randomBytes(8).toString('hex')}`;
  db.prepare('INSERT INTO payments (id, order_id, amount_cents) VALUES (?, ?, ?)').run(
    id, order.id, amountDue
  );
  res.status(201).json({
    payment: { id, orderId: order.id, amountCents: amountDue, status: 'requires_confirmation' },
  });
});

paymentsRouter.post('/:paymentId/confirm', asyncHandler(async (req, res) => {
  try {
  const user = req.user as AuthUser;
  const paymentId = parse(z.string().startsWith('pay_').max(40), req.params.paymentId);
  const body = parse(confirmSchema, req.body);

  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as
    | { id: string; order_id: string; status: string; amount_cents: number }
    | undefined;
  if (!payment) throw notFound('Payment');
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(payment.order_id) as OrderRow;
  if (order.user_id !== user.id) throw forbidden();
  if (payment.status !== 'requires_confirmation') {
    throw badRequest(`Payment already ${payment.status}`);
  }
  // Several intents can exist for one order; once any of them succeeds the
  // order must not be payable again through the others.
  if (order.status !== 'pending_payment') {
    throw badRequest(`Order is ${order.status} and cannot be paid again`);
  }

  const { number, expMonth, expYear } = body.card;
  if (!luhnValid(number)) {
    throw badRequest('Invalid card number', [{ field: 'card.number', message: 'Card number failed validation' }]);
  }
  const now = new Date();
  if (expYear < now.getFullYear() || (expYear === now.getFullYear() && expMonth < now.getMonth() + 1)) {
    throw badRequest('Card has expired', [{ field: 'card.expYear', message: 'Expiry date is in the past' }]);
  }

  // Simulate processor latency for realistic demo traffic.
  await new Promise((resolve) => setTimeout(resolve, 400));

  const declineCode = cardDeclineCode(number);

  if (declineCode) {
    db.prepare("UPDATE payments SET status = 'declined', decline_code = ? WHERE id = ?").run(
      declineCode, paymentId
    );
    throw paymentDeclined(
      declineCode,
      declineCode === 'insufficient_funds'
        ? 'Your card has insufficient funds'
        : 'Your card was declined'
    );
  }

  const last4 = number.slice(-4);
  const brand = cardBrand(number);
  const finalize = db.transaction(() => {
    // The pre-checks above ran before the simulated-latency await, so a
    // concurrent confirm may have finalized in the meantime. The conditional
    // updates make exactly one confirm win; the loser rolls back untouched.
    const claimed = db.prepare(
      "UPDATE payments SET status = 'succeeded', card_brand = ?, card_last4 = ? WHERE id = ? AND status = 'requires_confirmation'"
    ).run(brand, last4, paymentId);
    const paid = db.prepare(
      "UPDATE orders SET status = 'paid' WHERE id = ? AND status = 'pending_payment'"
    ).run(order.id);
    if (Number(claimed.changes) === 0 || Number(paid.changes) === 0) {
      throw badRequest('Order has already been paid');
    }
    const items = db.prepare('SELECT product_id, qty FROM order_items WHERE order_id = ?').all(order.id) as
      { product_id: number; qty: number }[];
    const decrement = db.prepare('UPDATE products SET stock = MAX(0, stock - ?) WHERE id = ?');
    for (const i of items) decrement.run(i.qty, i.product_id);
    if (order.cart_id) db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(order.cart_id);
  });
  finalize();

  paymentEvent(res, 'payment-success');
  res.json({
    payment: {
      id: paymentId,
      orderId: order.id,
      status: 'succeeded',
      amountCents: payment.amount_cents,
      cardBrand: brand,
      cardLast4: last4,
    },
  });
  } catch (err) {
    // Declines, invalid/expired cards, and every other non-success exit are the
    // card-testing failure signal.
    paymentEvent(res, 'payment-failure');
    throw err;
  }
}));
