import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import type { Product, Review, ReviewsResponse } from '../lib/types';
import { formatPrice, formatDate } from '../lib/format';
import { getErrorMessage } from '../lib/errors';
import { pushRecentlyViewed } from '../lib/storage';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import { useDeviceVerification } from '../context/FastlyChallengeContext';
import { ProductCard } from '../components/ProductCard';
import { DeviceVerification } from '../components/DeviceVerification';
import { Badge, EmptyState, Field, QtyStepper, Spinner, Stars } from '../components/ui';

export function ProductDetail() {
  const { slug } = useParams();
  const { addItem, busy } = useCart();
  const { verified } = useDeviceVerification();
  const [product, setProduct] = useState<Product | null>(null);
  const [related, setRelated] = useState<Product[]>([]);
  const [qty, setQty] = useState(1);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');

  useEffect(() => {
    setState('loading');
    setQty(1);
    window.scrollTo(0, 0);
    api<{ product: Product; related: Product[] }>(`/products/${slug}`)
      .then((res) => {
        setProduct(res.product);
        setRelated(res.related);
        setState('ready');
        pushRecentlyViewed({
          slug: res.product.slug,
          name: res.product.name,
          image: res.product.image,
          priceCents: res.product.priceCents,
        });
      })
      .catch((err) => {
        setState(err instanceof ApiError && err.status === 404 ? 'missing' : 'missing');
      });
  }, [slug]);

  if (state === 'loading') {
    return (
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-2">
        <div className="skeleton aspect-square rounded-3xl" />
        <div className="space-y-4 py-4">
          <div className="skeleton h-3 w-24 rounded" />
          <div className="skeleton h-9 w-3/4 rounded" />
          <div className="skeleton h-5 w-32 rounded" />
          <div className="skeleton h-24 w-full rounded" />
          <div className="skeleton h-12 w-48 rounded-full" />
        </div>
      </div>
    );
  }

  if (state === 'missing' || !product) {
    return (
      <EmptyState
        title="Product not found"
        body="This piece may have sold out or been retired from the collection."
        action={
          <Link to="/shop" className="rounded-full bg-snow px-6 py-2.5 text-sm font-medium text-carbon transition hover:bg-accent">
            Back to shop
          </Link>
        }
      />
    );
  }

  const inStock = product.stock > 0;

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
      <nav className="mb-6 text-sm text-muted" aria-label="Breadcrumb">
        <Link to="/" className="hover:text-accent">Home</Link>
        <span className="mx-2">/</span>
        <Link to="/shop" className="hover:text-accent">Shop</Link>
        {product.category && (
          <>
            <span className="mx-2">/</span>
            <Link to={`/shop?category=${product.category.slug}`} className="hover:text-accent">
              {product.category.name}
            </Link>
          </>
        )}
      </nav>

      <div className="grid gap-10 lg:grid-cols-2 lg:gap-16">
        <div className="relative overflow-hidden rounded-3xl">
          <img src={product.image} alt={product.name} className="aspect-square w-full object-cover" />
          {product.badge && (
            <div className="absolute top-4 left-4">
              <Badge>{product.badge}</Badge>
            </div>
          )}
        </div>

        <div className="animate-fade-up">
          <p className="text-xs font-semibold tracking-widest text-muted uppercase">
            {product.category?.name} · {product.sku}
          </p>
          <h1 className="font-display mt-2 text-3xl leading-tight md:text-4xl">{product.name}</h1>
          <div className="mt-3">
            <Stars rating={product.rating} count={product.ratingCount} />
          </div>

          <div className="mt-5 flex items-baseline gap-3">
            <span className="text-2xl font-semibold">{formatPrice(product.priceCents)}</span>
            {product.compareAtCents && (
              <>
                <span className="text-lg text-muted line-through">{formatPrice(product.compareAtCents)}</span>
                <span className="rounded-full bg-terracotta/10 px-2 py-0.5 text-xs font-semibold text-terracotta">
                  Save {formatPrice(product.compareAtCents - product.priceCents)}
                </span>
              </>
            )}
          </div>

          <p className="mt-6 leading-relaxed text-muted">{product.description}</p>

          <div className="mt-6 flex items-center gap-2 text-sm">
            <span className={`h-2 w-2 rounded-full ${inStock ? 'bg-accent' : 'bg-terracotta'}`} />
            {inStock ? (
              <span>
                In stock
                {product.stock <= 8 && <span className="text-terracotta"> — only {product.stock} left</span>}
              </span>
            ) : (
              <span className="text-terracotta">Out of stock</span>
            )}
          </div>

          <div className="mt-7 flex flex-wrap items-center gap-4">
            <QtyStepper qty={qty} onChange={setQty} max={Math.min(100, product.stock)} disabled={!inStock} />
            <button
              disabled={!inStock || busy || !verified}
              onClick={() => void addItem(product.id, qty).catch(() => {})}
              className="flex items-center gap-2 rounded-full bg-accent px-8 py-3.5 text-sm font-semibold text-carbon transition hover:bg-accent-light disabled:opacity-50"
            >
              {busy && <Spinner className="h-4 w-4" />}
              {inStock ? 'Add to garage' : 'Out of stock'}
            </button>
          </div>
          <DeviceVerification className="mt-3" />

          <dl className="mt-10 divide-y divide-line/60 border-y border-line/60 text-sm">
            {[
              ['Shipping', 'Free insured shipping on orders over $250. Otherwise $8 flat, fully tracked.'],
              ['Returns', '14-day returns on unsigned items. Race-worn and signed pieces are final sale.'],
              ['Provenance', 'Every piece ships with its certificate of authenticity and team paperwork.'],
            ].map(([title, body]) => (
              <div key={title} className="grid grid-cols-3 gap-4 py-4">
                <dt className="font-medium">{title}</dt>
                <dd className="col-span-2 text-muted">{body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      <ProductReviews slug={product.slug} />

      {related.length > 0 && (
        <section className="mt-20">
          <h2 className="font-display mb-6 text-2xl">You may also like</h2>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4 lg:gap-6">
            {related.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function ProductReviews({ slug }: { slug: string }) {
  const { user } = useAuth();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [summary, setSummary] = useState<{ count: number; average: number }>({ count: 0, average: 0 });
  const [loading, setLoading] = useState(true);

  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api<ReviewsResponse>(`/products/${slug}/reviews`)
      .then((res) => {
        if (!active) return;
        setReviews(res.items);
        setSummary(res.summary);
      })
      .catch(() => {})
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [slug]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (body.trim().length < 3) {
      setError('Write at least a few words.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await api<{ review: Review }>(`/products/${slug}/reviews`, {
        method: 'POST',
        body: { rating, title: title.trim() || undefined, body: body.trim() },
      });
      // Content is escaped by React on render — the injection demo exercises the
      // WAF without the app being vulnerable.
      setReviews((prev) => [res.review, ...prev]);
      setSummary((prev) => {
        const count = prev.count + 1;
        const average = Math.round(((prev.average * prev.count + rating) / count) * 10) / 10;
        return { count, average };
      });
      setTitle('');
      setBody('');
      setRating(5);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-20" aria-labelledby="reviews-heading">
      <div className="mb-6 flex flex-wrap items-baseline gap-3">
        <h2 id="reviews-heading" className="font-display text-2xl">Reviews</h2>
        {summary.count > 0 && (
          <span className="flex items-center gap-2 text-sm text-muted">
            <Stars rating={summary.average} /> {summary.average} · {summary.count} review{summary.count === 1 ? '' : 's'}
          </span>
        )}
      </div>

      <div className="grid gap-10 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {loading ? (
            <div className="flex py-8 text-accent"><Spinner className="h-6 w-6" /></div>
          ) : reviews.length === 0 ? (
            <p className="text-sm text-muted">No reviews yet — be the first to share your verdict.</p>
          ) : (
            reviews.map((r) => (
              <article key={r.id} className="rounded-2xl bg-panel p-5 shadow-sm">
                <div className="flex items-center justify-between gap-3">
                  <Stars rating={r.rating} />
                  <span className="text-xs text-muted">{formatDate(r.createdAt)}</span>
                </div>
                {r.title && <h3 className="mt-2 font-medium">{r.title}</h3>}
                <p className="mt-1 text-sm leading-relaxed text-muted">{r.body}</p>
                <p className="mt-3 text-xs text-muted">— {r.author}</p>
              </article>
            ))
          )}
        </div>

        <div>
          <div className="rounded-2xl bg-panel p-6 shadow-sm">
            <h3 className="font-display text-lg">Write a review</h3>
            {user ? (
              <form onSubmit={submit} className="mt-4 space-y-4" noValidate>
                <div>
                  <span className="mb-1.5 block text-sm font-medium">Rating</span>
                  <div className="flex gap-1" role="radiogroup" aria-label="Rating">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setRating(n)}
                        aria-label={`${n} star${n === 1 ? '' : 's'}`}
                        aria-pressed={rating === n}
                        className={`text-2xl leading-none transition ${n <= rating ? 'text-gold' : 'text-line hover:text-gold/60'}`}
                      >
                        ★
                      </button>
                    ))}
                  </div>
                </div>
                <Field
                  label="Title (optional)"
                  value={title}
                  maxLength={120}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Museum quality"
                />
                <div>
                  <label htmlFor="review-body" className="mb-1.5 block text-sm font-medium">Your review</label>
                  <textarea
                    id="review-body"
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    rows={4}
                    maxLength={2000}
                    placeholder="Arrived faster than a Red Bull pit stop…"
                    className="w-full rounded-lg border border-line bg-graphite/70 px-3 py-2 text-sm outline-none transition placeholder:text-muted/70 focus:border-accent"
                  />
                </div>
                {error && <p className="text-xs text-terracotta">{error}</p>}
                <button
                  disabled={busy || !body.trim()}
                  className="flex items-center gap-2 rounded-full bg-accent px-6 py-2.5 text-sm font-semibold text-carbon transition hover:bg-accent-light disabled:opacity-60"
                >
                  {busy && <Spinner className="h-4 w-4" />}
                  Post review
                </button>
              </form>
            ) : (
              <p className="mt-3 text-sm text-muted">
                <Link to="/login" className="text-accent hover:underline">Sign in</Link> to leave a review.
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
