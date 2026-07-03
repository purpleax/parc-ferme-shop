import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { formatPrice } from '../lib/format';
import { extractFieldErrors, getErrorMessage } from '../lib/errors';
import { useAuth } from '../context/AuthContext';
import { Field, Spinner } from '../components/ui';

interface CheckResult {
  valid: boolean;
  code: string;
  balanceCents: number;
}

const DENOMINATIONS = [2500, 5000, 10000, 25000];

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
    <div className="mx-auto max-w-md space-y-8 px-4 py-16 sm:px-6">
      <BuyGiftCard />
      <div className="animate-fade-up rounded-3xl bg-panel p-8 shadow-sm">
        <h2 className="font-display text-2xl">Gift card balance</h2>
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

interface IssuedCard {
  code: string;
  balanceCents: number;
}

function BuyGiftCard() {
  const { user } = useAuth();
  const [amount, setAmount] = useState(5000);
  const [card, setCard] = useState({ number: '', expiry: '', cvc: '', name: '' });
  const [recipient, setRecipient] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [issued, setIssued] = useState<IssuedCard | null>(null);
  const [busy, setBusy] = useState(false);

  const formatCardNumber = (raw: string) =>
    raw.replace(/\D/g, '').slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ');
  const formatExpiry = (raw: string) => {
    const d = raw.replace(/\D/g, '').slice(0, 4);
    return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setErrors({});
    const [mm, yy] = card.expiry.split('/').map((s) => s.trim());
    const next: Record<string, string> = {};
    if (card.number.replace(/\s/g, '').length < 13) next['card.number'] = 'Enter a card number';
    if (!mm || !yy) next['card.expiry'] = 'Use MM/YY';
    if (!/^\d{3,4}$/.test(card.cvc)) next['card.cvc'] = '3–4 digits';
    if (card.name.trim().length < 2) next['card.name'] = 'Name on card';
    if (Object.keys(next).length) {
      setErrors(next);
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ giftCard: IssuedCard }>('/gift-cards/purchase', {
        method: 'POST',
        body: {
          amountCents: amount,
          recipientEmail: recipient.trim() || undefined,
          card: {
            number: card.number.replace(/\s/g, ''),
            expMonth: Number(mm),
            expYear: 2000 + Number(yy),
            cvc: card.cvc,
            name: card.name,
          },
        },
      });
      setIssued(res.giftCard);
      setCard({ number: '', expiry: '', cvc: '', name: '' });
      setRecipient('');
    } catch (err) {
      const fe = extractFieldErrors(err);
      if (fe['card.expYear'] || fe['card.expMonth']) fe['card.expiry'] = fe['card.expYear'] ?? fe['card.expMonth'];
      setErrors(fe);
      setFormError(err instanceof ApiError ? err.message : getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="animate-fade-up rounded-3xl bg-panel p-8 shadow-sm">
      <h1 className="font-display text-2xl">Buy a gift card</h1>
      <p className="mt-1 text-sm text-muted">
        Pick an amount and we'll issue a code you can spend at checkout.
      </p>

      {issued ? (
        <div role="status" className="animate-fade-up mt-5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-4 text-sm">
          <p className="text-muted">Your new gift card ({formatPrice(issued.balanceCents)})</p>
          <p className="mt-1 font-display text-2xl tracking-wide text-snow">{issued.code}</p>
          <p className="mt-2 text-xs text-muted">Apply it at checkout, or check its balance below. Keep it safe — anyone with the code can spend it.</p>
          <button
            type="button"
            onClick={() => setIssued(null)}
            className="mt-3 rounded-full border border-line px-4 py-1.5 text-xs font-medium transition hover:border-accent hover:text-accent"
          >
            Buy another
          </button>
        </div>
      ) : !user ? (
        <p className="mt-4 text-sm text-muted">
          <Link to="/login" className="text-accent hover:underline">Sign in</Link> to buy a gift card.
        </p>
      ) : (
        <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
          <div>
            <span className="mb-1.5 block text-sm font-medium">Amount</span>
            <div className="grid grid-cols-4 gap-2">
              {DENOMINATIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setAmount(d)}
                  aria-pressed={amount === d}
                  className={`rounded-lg border px-2 py-2 text-sm font-medium transition ${
                    amount === d ? 'border-accent bg-accent/10 text-accent' : 'border-line hover:border-accent/60'
                  }`}
                >
                  {formatPrice(d)}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-gold/40 bg-gold/10 px-4 py-2.5 text-xs leading-relaxed text-muted">
            <span className="font-semibold text-snow">Mock payment:</span> use 4242 4242 4242 4242. Any future expiry, any CVC.
          </div>

          <Field
            label="Card number"
            inputMode="numeric"
            placeholder="4242 4242 4242 4242"
            value={card.number}
            error={errors['card.number']}
            onChange={(e) => setCard({ ...card, number: formatCardNumber(e.target.value) })}
            autoComplete="cc-number"
          />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Expiry (MM/YY)" inputMode="numeric" placeholder="12/30" value={card.expiry} error={errors['card.expiry']}
              onChange={(e) => setCard({ ...card, expiry: formatExpiry(e.target.value) })} autoComplete="cc-exp" />
            <Field label="CVC" inputMode="numeric" placeholder="123" value={card.cvc} error={errors['card.cvc']}
              onChange={(e) => setCard({ ...card, cvc: e.target.value.replace(/\D/g, '').slice(0, 4) })} autoComplete="cc-csc" />
            <Field label="Name on card" value={card.name} error={errors['card.name']}
              onChange={(e) => setCard({ ...card, name: e.target.value })} autoComplete="cc-name" />
          </div>
          <Field
            label="Recipient email (optional)"
            type="email"
            placeholder="friend@example.com"
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
          />
          {formError && <p className="text-xs text-terracotta">{formError}</p>}
          <button
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3 text-sm font-semibold text-carbon transition hover:bg-accent-light disabled:opacity-60"
          >
            {busy && <Spinner className="h-4 w-4" />}
            Buy {formatPrice(amount)} gift card
          </button>
        </form>
      )}
    </div>
  );
}
