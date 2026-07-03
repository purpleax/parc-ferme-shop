import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { notFound } from '../errors.js';
import { parse } from '../middleware.js';
import { imageUrl } from './helpers.js';

// "Paddock Notes" — an in-character editorial blog. Pure public, cacheable content
// (no auth, no per-user data), so it's a good CDN cache-hit story alongside the
// catalogue. No security signal here; it just makes the store feel inhabited.
const router = Router();

interface PostRow {
  slug: string;
  title: string;
  excerpt: string;
  body: string;
  author: string;
  tag: string;
  image_seed: string;
  published_at: string;
}

const mapSummary = (r: PostRow) => ({
  slug: r.slug,
  title: r.title,
  excerpt: r.excerpt,
  author: r.author,
  tag: r.tag,
  image: r.image_seed ? imageUrl(r.image_seed) : null,
  publishedAt: r.published_at,
});

router.get('/posts', (_req, res) => {
  const rows = db
    .prepare('SELECT slug, title, excerpt, body, author, tag, image_seed, published_at FROM posts ORDER BY published_at DESC')
    .all() as PostRow[];
  res.json({ items: rows.map(mapSummary) });
});

router.get('/posts/:slug', (req, res) => {
  const slug = parse(z.string().min(1).max(120), req.params.slug);
  const row = db
    .prepare('SELECT slug, title, excerpt, body, author, tag, image_seed, published_at FROM posts WHERE slug = ?')
    .get(slug) as PostRow | undefined;
  if (!row) throw notFound('Post');
  res.json({ post: { ...mapSummary(row), body: row.body } });
});

export default router;
