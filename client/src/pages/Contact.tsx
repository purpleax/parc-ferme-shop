import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { extractFieldErrors, getErrorMessage } from '../lib/errors';
import { Field, Spinner } from '../components/ui';

export function Contact() {
  const [form, setForm] = useState({ name: '', email: '', subject: '', message: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setErrors({});
    setBusy(true);
    try {
      await api('/contact', {
        method: 'POST',
        body: {
          name: form.name,
          email: form.email,
          subject: form.subject || undefined,
          message: form.message,
        },
      });
      setSent(true);
    } catch (err) {
      setErrors(extractFieldErrors(err));
      setFormError(err instanceof ApiError ? err.message : getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 sm:px-6">
        <div className="animate-fade-up rounded-3xl bg-panel p-8 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-accent text-xl text-carbon">✓</div>
          <h1 className="font-display mt-5 text-2xl">Message sent</h1>
          <p className="mt-2 text-sm text-muted">
            Thanks for reaching out — the paddock crew will get back to you shortly.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md px-4 py-16 sm:px-6">
      <div className="animate-fade-up rounded-3xl bg-panel p-8 shadow-sm">
        <h1 className="font-display text-2xl">Contact us</h1>
        <p className="mt-1 text-sm text-muted">
          Questions about a piece, an order, or provenance? Send us a note.
        </p>

        {formError && (
          <div role="alert" className="animate-fade-up mt-5 rounded-xl border border-terracotta/30 bg-terracotta/10 px-4 py-3 text-sm text-terracotta">
            {formError}
          </div>
        )}

        <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
          <Field label="Name" value={form.name} error={errors['name']} onChange={set('name')} autoComplete="name" />
          <Field label="Email" type="email" value={form.email} error={errors['email']} onChange={set('email')} autoComplete="email" />
          <Field label="Subject (optional)" value={form.subject} error={errors['subject']} onChange={set('subject')} />
          <div>
            <label htmlFor="contact-message" className="mb-1.5 block text-sm font-medium">Message</label>
            <textarea
              id="contact-message"
              value={form.message}
              onChange={set('message')}
              rows={5}
              maxLength={2000}
              placeholder="How can we help?"
              className="w-full rounded-lg border border-line bg-graphite/70 px-3 py-2 text-sm outline-none transition placeholder:text-muted/70 focus:border-accent"
            />
            {errors['message'] && <p className="mt-1 text-xs text-terracotta">{errors['message']}</p>}
          </div>
          <button
            disabled={busy || !form.name.trim() || !form.email.trim() || form.message.trim().length < 10}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3 text-sm font-semibold text-carbon transition hover:bg-accent-light disabled:opacity-60"
          >
            {busy && <Spinner className="h-4 w-4" />}
            Send message
          </button>
        </form>
      </div>
    </div>
  );
}
