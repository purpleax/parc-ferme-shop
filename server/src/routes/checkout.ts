import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { conflict, notFound } from '../errors.js';
import { parse } from '../middleware.js';
import type { Response } from 'express';

// Promo-code validation — a classic code brute-forcing target. A valid, active
// code returns its discount terms (200); an unknown code 404s; a known-but-
// expired code is denied (409). Every response carries an X-Promo-Event header
// so a Fastly velocity / rate-limit rule keys off the origin's verdict, mirroring
// X-Auth-Event / X-Giftcard-Event. A brute-force run produces a stream of
// `promo-failure` with the occasional `promo-success` — the tell that codes are
// being guessed. A valid code can also be applied at checkout: the payment
// intent subtracts its discount from the amount charged (see paymentsRouter in
// orders.ts).
const router = Router();

export interface PromoRow {
  code: string;
  kind: 'percent' | 'fixed';
  value: number;
  min_subtotal_cents: number;
  active: number;
}

// Promo codes are alphanumeric (no separators, unlike gift cards).
export const PROMO_CODE_REGEX = /^[A-Z0-9]{4,24}$/;

// The discount a promo yields against a given subtotal, in cents. `percent`
// takes `value` percentage points off; `fixed` is a flat cents amount. Capped at
// the subtotal so a discount can never exceed the goods total.
export function promoDiscountCents(promo: Pick<PromoRow, 'kind' | 'value'>, subtotalCents: number): number {
  const raw = promo.kind === 'percent' ? Math.round((subtotalCents * promo.value) / 100) : promo.value;
  return Math.min(raw, subtotalCents);
}

// Origin-set outcome signal for Fastly promo-abuse rules. Attempt = any request
// to this endpoint (header present); the value is the outcome.
function promoEvent(res: Response, event: string) {
  res.setHeader('X-Promo-Event', event);
}

const checkSchema = z.object({
  code: z.string().trim().toUpperCase().regex(PROMO_CODE_REGEX, 'Enter a valid promo code'),
});

router.post('/promo', (req, res) => {
  const { code } = parse(checkSchema, req.body);
  const promo = db
    .prepare('SELECT code, kind, value, min_subtotal_cents, active FROM promo_codes WHERE code = ?')
    .get(code) as PromoRow | undefined;

  if (!promo) {
    promoEvent(res, 'promo-failure');
    throw notFound('Promo code');
  }
  if (!promo.active) {
    // A known-but-expired code is a distinct "denied" outcome, separate from an
    // unknown one — the promo analogue of a voided gift card.
    promoEvent(res, 'promo-failure');
    throw conflict('PROMO_EXPIRED', 'This promo code is no longer valid');
  }

  promoEvent(res, 'promo-success');
  res.json({
    valid: true,
    code: promo.code,
    kind: promo.kind,
    value: promo.value,
    minSubtotalCents: promo.min_subtotal_cents,
  });
});

export default router;
