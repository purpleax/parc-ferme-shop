import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { formatDate, ORDER_STATUS_LABELS } from '../lib/format';
import { getErrorMessage } from '../lib/errors';
import { Field, Spinner, StatusBadge } from '../components/ui';

interface TrackResult {
  id: string;
  status: string;
  destinationCity: string;
  placedAt: string;
}

export function TrackOrder() {
  const [id, setId] = useState('');
  const [result, setResult] = useState<TrackResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setResult(null);
    setError(null);
    setBusy(true);
    try {
      const res = await api<{ order: TrackResult }>(`/track/${encodeURIComponent(id.trim())}`);
      setResult(res.order);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? "We couldn't find an order with that number." : getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-16 sm:px-6">
      <div className="animate-fade-up rounded-3xl bg-panel p-8 shadow-sm">
        <h1 className="font-display text-2xl">Track your order</h1>
        <p className="mt-1 text-sm text-muted">
          Enter your order number to see its status. No sign-in needed.
        </p>

        <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
          <Field
            label="Order number"
            value={id}
            onChange={(e) => setId(e.target.value.toUpperCase())}
            placeholder="PF-1A7F2K"
            autoComplete="off"
            spellCheck={false}
          />
          <button
            disabled={busy || id.trim().length === 0}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3 text-sm font-semibold text-carbon transition hover:bg-accent-light disabled:opacity-60"
          >
            {busy && <Spinner className="h-4 w-4" />}
            Track order
          </button>
        </form>

        {result && (
          <div role="status" className="animate-fade-up mt-5 rounded-xl border border-line/60 px-4 py-4 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Order <span className="font-mono text-snow">{result.id}</span></span>
              <StatusBadge status={result.status} />
            </div>
            <dl className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-muted">Status</dt><dd>{ORDER_STATUS_LABELS[result.status] ?? result.status}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Destination</dt><dd>{result.destinationCity}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Placed</dt><dd>{formatDate(result.placedAt)}</dd></div>
            </dl>
          </div>
        )}
        {error && (
          <div role="alert" className="animate-fade-up mt-5 rounded-xl border border-terracotta/30 bg-terracotta/10 px-4 py-3 text-sm text-terracotta">
            {error}
          </div>
        )}

        <div className="mt-6 rounded-xl border border-gold/40 bg-gold/10 px-4 py-3 text-xs leading-relaxed text-muted">
          <span className="font-semibold text-snow">Demo order:</span>{' '}
          <span className="font-mono">PF-1A7F2K</span> (delivered). Only status and destination
          city are shown — never any personal details.
        </div>
      </div>
    </div>
  );
}
