import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import type { Order } from '../lib/types';
import { formatDate, formatPrice } from '../lib/format';
import { EmptyState, ErrorState, Spinner, StatusBadge } from '../components/ui';

// Order history comes back a page at a time (newest first).
interface OrderHistoryResponse {
  orders: Order[];
  page: number;
  totalPages: number;
}

export function AccountOrders() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const load = () => {
    setError(null);
    api<OrderHistoryResponse>(`/orders?page=${page}`)
      .then((res) => {
        setOrders(res.orders);
        setTotalPages(res.totalPages ?? 1);
      })
      .catch((err) => setError(err.message ?? 'Could not load orders'));
  };

  useEffect(load, [page]);

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (orders === null) {
    return (
      <div className="flex justify-center py-32 text-accent">
        <Spinner className="h-8 w-8" />
      </div>
    );
  }

  if (orders.length === 0) {
    return (
      <EmptyState
        title="Your garage is empty"
        body="No orders on the board yet — once you place one, you'll track it here."
        action={
          <Link to="/shop" className="rounded-full bg-snow px-6 py-2.5 text-sm font-medium text-carbon transition hover:bg-accent">
            Enter the vault
          </Link>
        }
      />
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <h1 className="font-display mb-8 text-3xl">Your orders</h1>
      <div className="space-y-5">
        {orders.map((order) => (
          <div key={order.id} className="overflow-hidden rounded-2xl bg-panel shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-graphite/80 px-5 py-4">
              <div>
                <p className="font-semibold">{order.id}</p>
                <p className="text-xs text-muted">Placed {formatDate(order.createdAt)}</p>
              </div>
              <div className="flex items-center gap-4">
                <StatusBadge status={order.status} />
                <span className="font-semibold">{formatPrice(order.totalCents)}</span>
              </div>
            </div>
            <ul className="divide-y divide-graphite/60">
              {order.items?.map((item) => (
                <li key={item.id} className="flex items-center gap-4 px-5 py-3">
                  {item.image && <img src={item.image} alt="" className="h-12 w-12 rounded-lg object-cover" />}
                  <span className="min-w-0 flex-1 truncate text-sm">{item.name}</span>
                  <span className="text-sm text-muted">×{item.qty}</span>
                  <span className="text-sm font-medium">{formatPrice(item.lineTotalCents)}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {totalPages > 1 && (
        <nav className="mt-10 flex items-center justify-center gap-4" aria-label="Pagination">
          <button
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1}
            className="rounded-full bg-graphite px-5 py-2 text-sm font-medium transition hover:bg-line disabled:opacity-40"
          >
            Newer
          </button>
          <span className="text-sm text-muted">
            Page {page} of {totalPages}
          </span>
          <button
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages}
            className="rounded-full bg-graphite px-5 py-2 text-sm font-medium transition hover:bg-line disabled:opacity-40"
          >
            Older
          </button>
        </nav>
      )}
    </div>
  );
}
