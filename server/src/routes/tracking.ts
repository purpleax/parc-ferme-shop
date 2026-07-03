import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { notFound } from '../errors.js';
import { parse } from '../middleware.js';
import type { Response } from 'express';

// Public order tracking — deliberately a low-stakes enumeration / IDOR target.
// Order IDs are short and guessable (PF-XXXXXX), and this endpoint needs no auth,
// so walking the ID space is easy. That is the point: it returns only status +
// destination city, **never any PII** (no name, address, email, items or totals),
// so enumeration exposes nothing sensitive — it's here to demo the *pattern*
// (a velocity of 404 misses from one source) for an edge rate-limit / block rule,
// not to leak data. Every response sets X-Track-Event (track-found | track-miss)
// so a Fastly rule keys off the origin's verdict, like the other X-<Domain>-Event
// signals.
const router = Router();

function trackEvent(res: Response, event: string) {
  res.setHeader('X-Track-Event', event);
}

// Order IDs look like PF-1A7F2K; accept that shape (case-insensitive).
const idSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^PF-[A-Z0-9]{4,12}$/, 'Enter an order number like PF-1A7F2K');

router.get('/:orderId', (req, res) => {
  const id = parse(idSchema, req.params.orderId);
  const row = db
    .prepare('SELECT id, status, ship_city, created_at FROM orders WHERE id = ?')
    .get(id) as { id: string; status: string; ship_city: string; created_at: string } | undefined;

  if (!row) {
    trackEvent(res, 'track-miss');
    throw notFound('Order');
  }

  trackEvent(res, 'track-found');
  // Status + destination city + placed date only — no PII.
  res.json({
    order: {
      id: row.id,
      status: row.status,
      destinationCity: row.ship_city,
      placedAt: row.created_at,
    },
  });
});

export default router;
