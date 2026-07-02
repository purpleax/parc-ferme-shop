import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { formatPrice } from '../lib/format';
import { getErrorMessage } from '../lib/errors';
import { Field, Spinner } from '../components/ui';

interface CheckResult {
  valid: boolean;
  code: string;
  balanceCents: number;
}

export function GiftCards() {
  const [code, setCode] = useState('');
  const [result, setResult] = useState<CheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setResult(null);
    setError(null);
    setBusy(true);
    try {
      const res = await api<CheckResult>('/gift-cards/check', { method: 'POST', body: { code } });
      setResult(res);
    } catch (err) {
      // A 404 means the code isn't recognised; anything else is a real error.
      setError(err instanceof ApiError && err.status === 404 ? "We couldn't find that gift card." : getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-16 sm:px-6">
      <div className="animate-fade-up rounded-3xl bg-panel p-8 shadow-sm">
        <h1 className="font-display text-2xl">Gift card balance</h1>
        <p className="mt-1 text-sm text-muted">
          Enter your Parc Fermé gift card code to check the remaining balance.
        </p>

        <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
          <Field
            label="Gift card code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="PF-GIFT-XXXX-XXXX"
            autoComplete="off"
            spellCheck={false}
          />
          <button
            disabled={busy || code.trim().length === 0}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3 text-sm font-semibold text-carbon transition hover:bg-accent-light disabled:opacity-60"
          >
            {busy && <Spinner className="h-4 w-4" />}
            Check balance
          </button>
        </form>

        {result && (
          <div role="status" className="animate-fade-up mt-5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-4 text-sm">
            <p className="text-muted">Balance for <span className="font-mono text-snow">{result.code}</span></p>
            <p className="mt-1 font-display text-3xl text-snow">{formatPrice(result.balanceCents)}</p>
          </div>
        )}
        {error && (
          <div role="alert" className="animate-fade-up mt-5 rounded-xl border border-terracotta/30 bg-terracotta/10 px-4 py-3 text-sm text-terracotta">
            {error}
          </div>
        )}

        <div className="mt-6 rounded-xl border border-gold/40 bg-gold/10 px-4 py-3 text-xs leading-relaxed text-muted">
          <span className="font-semibold text-snow">Demo codes:</span>{' '}
          <span className="font-mono">PF-GIFT-FULL-0250</span> ($250) ·{' '}
          <span className="font-mono">PF-GIFT-GOLD-0100</span> ($100) ·{' '}
          <span className="font-mono">PF-GIFT-MINI-0025</span> ($25) ·{' '}
          <span className="font-mono">PF-GIFT-ZERO-0000</span> (out of credit) ·{' '}
          <span className="font-mono">PF-GIFT-VOID-0000</span> (denied)
        </div>
      </div>
    </div>
  );
}
