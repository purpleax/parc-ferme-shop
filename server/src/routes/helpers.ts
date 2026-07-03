import fs from 'node:fs';
import { config } from '../config.js';

export interface ProductRow {
  id: number;
  sku: string;
  slug: string;
  name: string;
  description: string;
  price_cents: number;
  compare_at_cents: number | null;
  category_id: number;
  category_slug?: string;
  category_name?: string;
  stock: number;
  rating: number;
  rating_count: number;
  badge: string | null;
  image_seed: string;
  featured: number;
  active: number;
  drop_at: string | null;
  drop_per_customer: number | null;
  created_at: string;
}

// Photos live in server/public/products/<seed>.<ext> (fetched by
// scripts/fetch-images.mjs, or added by hand). We accept the common web image
// formats and serve whatever is actually on disk — express.static sets the right
// Content-Type per extension. Products without a photo fall back to the generated
// SVG artwork. If several extensions share one seed, PHOTO_EXTENSIONS order wins.
const PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];
let photoCache: Map<string, string> | null = null;
let photoCacheTime = 0;

// Returns the on-disk extension for a seed's photo, or null if there's no photo.
function photoExt(seed: string): string | null {
  if (!photoCache || Date.now() - photoCacheTime > 10_000) {
    const map = new Map<string, string>();
    try {
      for (const file of fs.readdirSync(config.photosDir)) {
        const dot = file.lastIndexOf('.');
        if (dot < 1) continue;
        const ext = file.slice(dot + 1).toLowerCase();
        const rank = PHOTO_EXTENSIONS.indexOf(ext);
        if (rank === -1) continue;
        const name = file.slice(0, dot);
        const current = map.get(name);
        if (current === undefined || rank < PHOTO_EXTENSIONS.indexOf(current)) {
          map.set(name, ext);
        }
      }
    } catch {
      // photos dir missing — everything falls back to the generated SVG art
    }
    photoCache = map;
    photoCacheTime = Date.now();
  }
  return photoCache.get(seed) ?? null;
}

export function imageUrl(seed: string): string {
  const ext = photoExt(seed);
  return ext
    ? `/api/images/products/${seed}.${ext}`
    : `/api/images/products/${seed}.svg`;
}

export function mapProduct(row: ProductRow) {
  return {
    id: row.id,
    sku: row.sku,
    slug: row.slug,
    name: row.name,
    description: row.description,
    priceCents: row.price_cents,
    compareAtCents: row.compare_at_cents,
    category: row.category_slug
      ? { slug: row.category_slug, name: row.category_name }
      : undefined,
    stock: row.stock,
    rating: row.rating,
    ratingCount: row.rating_count,
    badge: row.badge,
    image: imageUrl(row.image_seed),
    featured: row.featured === 1,
    active: row.active === 1,
    drop: row.drop_at
      ? { at: row.drop_at, perCustomer: row.drop_per_customer, live: new Date(row.drop_at).getTime() <= Date.now() }
      : null,
    createdAt: row.created_at,
  };
}

export const PRODUCT_SELECT = `
  SELECT p.*, c.slug AS category_slug, c.name AS category_name
  FROM products p JOIN categories c ON c.id = p.category_id
`;

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

export function orderId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ123456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `PF-${suffix}`;
}
