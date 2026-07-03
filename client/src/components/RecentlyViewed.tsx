import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { formatPrice } from '../lib/format';
import { getRecentlyViewed } from '../lib/storage';
import type { Product, RecentProduct } from '../lib/types';

// Homepage ticker: shows the visitor's recently-viewed pieces (from localStorage),
// or falls back to "Trending" (top featured) for a first-time visitor.
export function RecentlyViewed() {
  const [items, setItems] = useState<RecentProduct[]>([]);
  const [label, setLabel] = useState<'Recently viewed' | 'Trending now'>('Recently viewed');

  useEffect(() => {
    const recent = getRecentlyViewed();
    if (recent.length > 0) {
      setItems(recent);
      setLabel('Recently viewed');
      return;
    }
    // First-time visitor — surface trending pieces instead of an empty rail.
    api<{ items: Product[] }>('/products/featured')
      .then((res) => {
        setItems(res.items.slice(0, 8).map((p) => ({ slug: p.slug, name: p.name, image: p.image, priceCents: p.priceCents })));
        setLabel('Trending now');
      })
      .catch(() => setItems([]));
  }, []);

  if (items.length === 0) return null;

  return (
    <section className="border-b border-line/60 bg-carbon">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <p className="mb-3 text-[11px] font-semibold tracking-[0.3em] text-muted uppercase">{label}</p>
        <div className="-mx-1 flex gap-3 overflow-x-auto pb-2">
          {items.map((p) => (
            <Link
              key={p.slug}
              to={`/product/${p.slug}`}
              className="group flex w-44 shrink-0 items-center gap-3 rounded-xl border border-line/60 bg-panel px-3 py-2 transition hover:border-accent/60"
            >
              <img src={p.image} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" loading="lazy" />
              <span className="min-w-0">
                <span className="block truncate text-xs font-medium text-snow transition group-hover:text-accent">{p.name}</span>
                <span className="block text-xs text-muted">{formatPrice(p.priceCents)}</span>
              </span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
