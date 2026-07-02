import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import type { Product } from '../lib/types';
import { formatPrice } from '../lib/format';
import { useCart } from '../context/CartContext';
import { useDeviceVerification } from '../context/FastlyChallengeContext';
import { DeviceVerification } from '../components/DeviceVerification';
import { ErrorState, ProductCardSkeleton, Spinner } from '../components/ui';

// Ticks once a second so countdowns stay live without per-card timers.
function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return d > 0 ? `${d}d ${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

function DropCard({ product, now }: { product: Product; now: number }) {
  const { addItem, busy } = useCart();
  const { verified } = useDeviceVerification();
  const dropAt = product.drop?.at ? new Date(product.drop.at).getTime() : 0;
  const live = now >= dropAt;
  const soldOut = product.stock <= 0;

  return (
    <div className="animate-fade-up overflow-hidden rounded-2xl bg-panel shadow-sm">
      <div className="relative aspect-[4/3] overflow-hidden">
        <img src={product.image} alt={product.name} className="h-full w-full object-cover" loading="lazy" />
        <span className={`absolute top-3 left-3 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ${
          live ? 'bg-accent text-carbon' : 'bg-carbon/80 text-snow'
        }`}>
          {live ? (soldOut ? 'Sold out' : 'Live now') : 'Dropping soon'}
        </span>
      </div>
      <div className="p-5">
        <h2 className="font-display text-lg leading-tight">{product.name}</h2>
        <p className="mt-1 text-sm text-muted">
          {formatPrice(product.priceCents)}
          {product.drop?.perCustomer != null && <span> · limit {product.drop.perCustomer} per customer</span>}
        </p>

        {live ? (
          <p className="mt-3 text-sm">
            {soldOut
              ? <span className="text-terracotta">This drop has sold out.</span>
              : <span className={product.stock <= 8 ? 'text-terracotta' : 'text-muted'}>{product.stock} of the drop remaining</span>}
          </p>
        ) : (
          <div className="mt-3">
            <p className="text-xs font-semibold tracking-widest text-muted uppercase">Drops in</p>
            <p className="font-display text-2xl tabular-nums text-snow">{countdown(dropAt - now)}</p>
          </div>
        )}

        <div className="mt-4">
          <button
            disabled={!live || soldOut || busy || !verified}
            onClick={() => void addItem(product.id, 1).catch(() => {})}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3 text-sm font-semibold text-carbon transition hover:bg-accent-light disabled:opacity-50"
          >
            {busy && <Spinner className="h-4 w-4" />}
            {!live ? 'Not yet live' : soldOut ? 'Sold out' : 'Add to garage'}
          </button>
          {live && !soldOut && <DeviceVerification className="mt-2 justify-center" />}
        </div>
      </div>
    </div>
  );
}

export function Drops() {
  const now = useNow();
  const [drops, setDrops] = useState<Product[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    api<{ items: Product[] }>('/drops')
      .then((res) => { if (!stale) setDrops(res.items); })
      .catch((err) => { if (!stale) setError(getErrorMessage(err, 'Failed to load drops')); });
    return () => { stale = true; };
  }, []);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <div className="mb-8">
        <h1 className="font-display text-3xl">Drops</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Limited releases, fixed quantities, one shot. When the clock hits zero the piece goes
          live — first come, first served, and strictly capped per customer.
        </p>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={() => setError(null)} />
      ) : !drops ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => <ProductCardSkeleton key={i} />)}
        </div>
      ) : drops.length === 0 ? (
        <p className="text-muted">No drops scheduled right now — check back soon.</p>
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {drops.map((p) => <DropCard key={p.id} product={p} now={now} />)}
        </div>
      )}
    </div>
  );
}
