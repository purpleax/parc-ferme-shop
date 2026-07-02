import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { notFound, unauthorized } from '../errors.js';
import { parse } from '../middleware.js';
import type { AuthUser } from '../types.js';
import type { Response } from 'express';

// Product reviews — user-generated free-text content, the natural landing spot
// for XSS / SQLi probes (a realistic WAF injection surface beyond search) and
// content spam. Reads are public; posting requires auth. Every write sets an
// X-Review-Event header (review-success | review-failure) so a Fastly
// content-spam / velocity rule can key off the origin's verdict, mirroring the
// other X-<Domain>-Event signals. The stored body is never rendered as HTML —
// the client escapes it (React), and queries are parameterised — so the demo
// exercises the WAF without the app actually being vulnerable.
const router = Router();

// Origin-set outcome signal for Fastly review-spam / velocity rules.
function reviewEvent(res: Response, event: string) {
  res.setHeader('X-Review-Event', event);
}

interface ReviewRow {
  id: number;
  author_name: string;
  rating: number;
  title: string;
  body: string;
  created_at: string;
}

function mapReview(r: ReviewRow) {
  return { id: r.id, author: r.author_name, rating: r.rating, title: r.title, body: r.body, createdAt: r.created_at };
}

function productIdBySlug(slug: string): number {
  const row = db
    .prepare('SELECT id FROM products WHERE slug = ? AND active = 1')
    .get(slug) as { id: number } | undefined;
  if (!row) throw notFound('Product');
  return row.id;
}

const slugSchema = z.string().min(1).max(120);

router.get('/products/:slug/reviews', (req, res) => {
  const slug = parse(slugSchema, req.params.slug);
  const productId = productIdBySlug(slug);
  const rows = db
    .prepare(
      'SELECT id, author_name, rating, title, body, created_at FROM reviews WHERE product_id = ? ORDER BY created_at DESC, id DESC LIMIT 100'
    )
    .all(productId) as ReviewRow[];
  const agg = db
    .prepare('SELECT COUNT(*) AS n, COALESCE(AVG(rating), 0) AS avg FROM reviews WHERE product_id = ?')
    .get(productId) as { n: number; avg: number };
  res.json({
    items: rows.map(mapReview),
    summary: { count: agg.n, average: Math.round(agg.avg * 10) / 10 },
  });
});

const createSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  title: z.string().trim().max(120).optional(),
  body: z.string().trim().min(3, 'Write at least a few words').max(2000),
});

router.post('/products/:slug/reviews', (req, res) => {
  try {
    // Auth is checked inside the try (not via requireAuth middleware) so the
    // 401 also carries X-Review-Event: review-failure, like every other exit.
    if (!req.user) throw unauthorized();
    const user = req.user as AuthUser;
    const slug = parse(slugSchema, req.params.slug);
    const productId = productIdBySlug(slug);
    const input = parse(createSchema, req.body);

    const result = db
      .prepare(
        'INSERT INTO reviews (product_id, user_id, author_name, rating, title, body) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(productId, user.id, user.name, input.rating, input.title ?? '', input.body);

    const row = db
      .prepare('SELECT id, author_name, rating, title, body, created_at FROM reviews WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as ReviewRow;

    reviewEvent(res, 'review-success');
    res.status(201).json({ review: mapReview(row) });
  } catch (err) {
    reviewEvent(res, 'review-failure');
    throw err;
  }
});

export default router;
