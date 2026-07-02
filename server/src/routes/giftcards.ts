import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { conflict, notFound } from '../errors.js';
import { parse } from '../middleware.js';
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

export default router;
