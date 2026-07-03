import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { badRequest, conflict, notFound, paymentDeclined } from '../errors.js';
import { parse, requireAuth } from '../middleware.js';
import { cardDeclineCode, luhnValid } from './orders.js';
import type { Response } from 'express';

// Gift-card balance check — a classic carding / enumeration target. A valid code
// returns its balance (200); an unknown or inactive code 404s. Every response
// carries an X-Giftcard-Event header so Fastly NGWAF card-testing (GC-VAL)
// templated rules key off the origin's verdict, mirroring X-Auth-Event /
// X-Payment-Event. A brute-force check produces a stream of `giftcard-check-failure`
// with the occasional `giftcard-check-success` — the tell that codes are being
// guessed. A valid code can also be applied at checkout (mock): the payment
// intent subtracts its balance from the amount charged — no decrement, no
// ledger (see paymentsRouter in orders.ts). Selling gift cards is still a
// planned follow-up (see DEMO-ENHANCEMENTS).
const router = Router();

// Origin-set outcome signal for Fastly NGWAF GC-VAL templated rules. Attempt =
// any request to this endpoint (header present); the value is the outcome.
function giftcardEvent(res: Response, event: string) {
  res.setHeader('X-Giftcard-Event', event);
}

const checkSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{6,24}$/, 'Enter a valid gift card code'),
});

router.post('/check', (req, res) => {
  const { code } = parse(checkSchema, req.body);
  const card = db
    .prepare('SELECT code, balance_cents, active FROM gift_cards WHERE code = ?')
    .get(code) as { code: string; balance_cents: number; active: number } | undefined;

  if (!card) {
    giftcardEvent(res, 'giftcard-check-failure');
    throw notFound('Gift card');
  }
  if (!card.active) {
    // A known-but-voided card is a distinct "denied" outcome (like a declined
    // test credit card), separate from an unknown code.
    giftcardEvent(res, 'giftcard-check-failure');
    throw conflict('GIFT_CARD_VOID', 'This gift card has been voided and can no longer be used');
  }

  giftcardEvent(res, 'giftcard-check-success');
  res.json({ valid: true, code: card.code, balanceCents: card.balance_cents });
});

// ---------- Selling gift cards ----------
// Buying a gift card mints a brand-new funded code (mock payment: the card is
// Luhn-checked, the test cards decline, and the data is discarded — no order,
// no ledger). Buying gift cards with stolen cards is a classic fraud pattern, so
// the purchase carries its own X-Giftcard-Event values (giftcard-purchase-*) for
// Fastly rules, alongside the existing balance-check signals.
const PRESET_AMOUNTS = [2500, 5000, 10000, 25000]; // $25 / $50 / $100 / $250

const purchaseSchema = z.object({
  amountCents: z.number().int().refine((n) => PRESET_AMOUNTS.includes(n), 'Choose a valid gift-card amount'),
  recipientEmail: z.string().trim().toLowerCase().email().optional(),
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

// PF-GIFT-XXXX-XXXX, avoiding the ambiguous chars the seeded codes also skip.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newGiftCardCode(): string {
  const block = () =>
    Array.from({ length: 4 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
  return `PF-GIFT-${block()}-${block()}`;
}

router.post('/purchase', requireAuth, (req, res) => {
  try {
    const body = parse(purchaseSchema, req.body);
    const { number, expMonth, expYear } = body.card;

    if (!luhnValid(number)) {
      throw badRequest('Invalid card number', [{ field: 'card.number', message: 'Card number failed validation' }]);
    }
    const now = new Date();
    if (expYear < now.getFullYear() || (expYear === now.getFullYear() && expMonth < now.getMonth() + 1)) {
      throw badRequest('Card has expired', [{ field: 'card.expYear', message: 'Expiry date is in the past' }]);
    }
    const decline = cardDeclineCode(number);
    if (decline) {
      throw paymentDeclined(
        decline,
        decline === 'insufficient_funds' ? 'Your card has insufficient funds' : 'Your card was declined'
      );
    }

    // Mint a unique funded code (retry on the rare collision).
    let code = newGiftCardCode();
    while (db.prepare('SELECT 1 FROM gift_cards WHERE code = ?').get(code)) code = newGiftCardCode();
    db.prepare('INSERT INTO gift_cards (code, balance_cents, active) VALUES (?, ?, 1)').run(code, body.amountCents);

    giftcardEvent(res, 'giftcard-purchase-success');
    res.status(201).json({ giftCard: { code, balanceCents: body.amountCents } });
  } catch (err) {
    giftcardEvent(res, 'giftcard-purchase-failure');
    throw err;
  }
});

export default router;
