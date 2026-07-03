import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { api, ApiError } from '../lib/api';
import { formatPrice } from '../lib/format';
import { useToast } from '../context/ToastContext';

interface Suggestion {
  type: 'category' | 'product';
  slug: string;
  name: string;
  priceCents?: number;
  image?: string;
}

function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`font-display tracking-tight uppercase ${className}`}>
      Parc<span className="text-accent">/</span>Fermé
    </span>
  );
}

function SearchBox({ onDone }: { onDone?: () => void }) {
  const [value, setValue] = useState('');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const boxRef = useRef<HTMLDivElement>(null);

  // Debounced typeahead: a real user pauses between keystrokes, so we wait ~180ms
  // before hitting /api/search/suggest. (A bot that skips the debounce and floods
  // the endpoint is exactly what the edge rate-limit rule is there to catch.)
  useEffect(() => {
    const term = value.trim();
    if (term.length < 2) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(() => {
      api<{ suggestions: Suggestion[] }>(`/search/suggest?q=${encodeURIComponent(term)}`)
        .then((res) => setSuggestions(res.suggestions))
        .catch(() => setSuggestions([]));
    }, 180);
    return () => clearTimeout(timer);
  }, [value]);

  // Close the dropdown on an outside click.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const reset = () => {
    setValue('');
    setSuggestions([]);
    setOpen(false);
    onDone?.();
  };

  const go = (s: Suggestion) => {
    navigate(s.type === 'category' ? `/shop?category=${s.slug}` : `/product/${s.slug}`);
    reset();
  };

  return (
    <div ref={boxRef} className="relative">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (!value.trim()) return;
          navigate(`/shop?search=${encodeURIComponent(value.trim())}`);
          reset();
        }}
      >
        <input
          type="search"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          autoComplete="off"
          placeholder="Search the vault…"
          aria-label="Search products"
          className="w-full rounded-full border border-line bg-graphite/70 px-4 py-2 text-sm text-snow outline-none transition placeholder:text-muted/70 focus:border-accent focus:bg-graphite focus:ring-2 focus:ring-accent/25 md:w-52 md:focus:w-64"
        />
      </form>

      {open && suggestions.length > 0 && (
        <ul
          role="listbox"
          aria-label="Search suggestions"
          className="absolute left-0 right-0 z-50 mt-2 overflow-hidden rounded-2xl border border-line bg-panel shadow-xl md:w-64"
        >
          {suggestions.map((s) => (
            <li key={`${s.type}-${s.slug}`}>
              <button
                type="button"
                onClick={() => go(s)}
                className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition hover:bg-graphite"
              >
                {s.type === 'product' && s.image ? (
                  <img src={s.image} alt="" className="h-8 w-8 shrink-0 rounded object-cover" />
                ) : (
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-graphite text-[10px] font-semibold tracking-wide text-muted uppercase">
                    Cat
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-snow">{s.name}</span>
                {s.type === 'product' && s.priceCents !== undefined && (
                  <span className="shrink-0 text-xs text-muted">{formatPrice(s.priceCents)}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Navbar() {
  const { user, logout } = useAuth();
  const { cart } = useCart();
  const [menuOpen, setMenuOpen] = useState(false);
  const navigate = useNavigate();
  const itemCount = cart?.itemCount ?? 0;

  const navLink = ({ isActive }: { isActive: boolean }) =>
    `text-sm transition hover:text-snow ${isActive ? 'font-semibold text-accent' : 'text-muted'}`;

  return (
    <header className="sticky top-0 z-40 border-b border-line/70 bg-carbon/80 backdrop-blur-lg">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-8">
          <Link to="/" aria-label="Parc Fermé home">
            <Wordmark className="text-lg whitespace-nowrap" />
          </Link>
          <nav className="hidden items-center gap-6 md:flex" aria-label="Main">
            <NavLink to="/shop" className={navLink}>
              The vault
            </NavLink>
            <NavLink to="/shop?sort=newest" className={() => 'text-sm text-muted transition hover:text-snow'}>
              New arrivals
            </NavLink>
            <NavLink to="/drops" className={navLink}>
              Drops
            </NavLink>
            <NavLink to="/information" className={navLink}>
              F1 history
            </NavLink>
            <NavLink to="/champions" className={navLink}>
              Champions
            </NavLink>
            <NavLink to="/journal" className={navLink}>
              Paddock Notes
            </NavLink>
            <NavLink to="/about" className={navLink}>
              About
            </NavLink>
            {user?.role === 'admin' && (
              <NavLink to="/admin" className={navLink}>
                Admin
              </NavLink>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden md:block">
            <SearchBox />
          </div>

          {user ? (
            <div className="hidden items-center gap-3 md:flex">
              <Link to="/account/orders" className="text-sm text-muted transition hover:text-snow">
                {user.name.split(' ')[0]}
              </Link>
              <button
                onClick={() => {
                  logout();
                  navigate('/');
                }}
                className="text-sm text-muted transition hover:text-accent"
              >
                Sign out
              </button>
            </div>
          ) : (
            <Link to="/login" className="hidden text-sm text-muted transition hover:text-snow md:block">
              Sign in
            </Link>
          )}

          <Link
            to="/cart"
            className="relative flex h-10 w-10 items-center justify-center rounded-full bg-snow text-carbon transition hover:bg-accent"
            aria-label={`Shopping bag, ${itemCount} items`}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M6 7h12l1 14H5L6 7z" />
              <path d="M9 7a3 3 0 0 1 6 0" />
            </svg>
            {itemCount > 0 && (
              <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[11px] font-bold text-white">
                {itemCount}
              </span>
            )}
          </Link>

          <button
            className="flex h-10 w-10 items-center justify-center rounded-full transition hover:bg-graphite md:hidden"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Toggle menu"
            aria-expanded={menuOpen}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none">
              {menuOpen ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
      </div>

      {menuOpen && (
        <nav className="animate-fade-up border-t border-line/70 px-4 py-4 md:hidden" aria-label="Mobile">
          <SearchBox onDone={() => setMenuOpen(false)} />
          <div className="mt-4 flex flex-col gap-3">
            <Link to="/shop" onClick={() => setMenuOpen(false)} className="text-sm font-medium">
              The vault
            </Link>
            <Link to="/information" onClick={() => setMenuOpen(false)} className="text-sm">
              F1 history
            </Link>
            <Link to="/champions" onClick={() => setMenuOpen(false)} className="text-sm">
              Champions
            </Link>
            <Link to="/journal" onClick={() => setMenuOpen(false)} className="text-sm">
              Paddock Notes
            </Link>
            <Link to="/about" onClick={() => setMenuOpen(false)} className="text-sm">
              About
            </Link>
            {user ? (
              <>
                <Link to="/account/orders" onClick={() => setMenuOpen(false)} className="text-sm">
                  My orders
                </Link>
                {user.role === 'admin' && (
                  <Link to="/admin" onClick={() => setMenuOpen(false)} className="text-sm">
                    Admin dashboard
                  </Link>
                )}
                <button
                  onClick={() => {
                    logout();
                    setMenuOpen(false);
                    navigate('/');
                  }}
                  className="text-left text-sm text-accent"
                >
                  Sign out
                </button>
              </>
            ) : (
              <Link to="/login" onClick={() => setMenuOpen(false)} className="text-sm">
                Sign in
              </Link>
            )}
          </div>
        </nav>
      )}
    </header>
  );
}

function NewsletterForm() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/newsletter', { method: 'POST', body: { email } });
      toast('You’re on the pit wall.');
      setEmail('');
    } catch (err) {
      toast(err instanceof ApiError ? err.message : 'Subscription failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex gap-2">
      <input
        type="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="Email address"
        aria-label="Email address"
        className="w-full rounded-full border border-line bg-graphite px-4 py-2.5 text-sm text-snow outline-none placeholder:text-muted/70 focus:border-accent"
      />
      <button
        disabled={busy}
        className="shrink-0 rounded-full bg-accent px-5 py-2.5 text-sm font-bold text-carbon uppercase transition hover:bg-accent-light disabled:opacity-60"
      >
        {busy ? '…' : 'Join'}
      </button>
    </form>
  );
}

function Footer() {
  return (
    <footer className="mt-20 border-t border-line/70 bg-graphite/40">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-4">
        <div className="md:col-span-2">
          <Wordmark className="text-lg" />
          <p className="mt-3 max-w-sm text-sm leading-relaxed text-muted">
            Authenticated Formula 1 memorabilia. A fictional storefront built for API security
            demonstrations — no real products, payments or personal data.
          </p>
        </div>
        <div>
          <p className="text-xs font-semibold tracking-widest text-muted uppercase">Explore</p>
          <ul className="mt-3 space-y-2 text-sm">
            <li><Link className="transition hover:text-accent" to="/shop">The vault</Link></li>
            <li><Link className="transition hover:text-accent" to="/shop?sort=newest">New arrivals</Link></li>
            <li><Link className="transition hover:text-accent" to="/information">F1 history</Link></li>
            <li><Link className="transition hover:text-accent" to="/champions">Champions</Link></li>
            <li><Link className="transition hover:text-accent" to="/journal">Paddock Notes</Link></li>
            <li><Link className="transition hover:text-accent" to="/gift-cards">Gift card balance</Link></li>
            <li><Link className="transition hover:text-accent" to="/track">Track your order</Link></li>
            <li><Link className="transition hover:text-accent" to="/contact">Contact us</Link></li>
            <li><Link className="transition hover:text-accent" to="/about">About</Link></li>
            <li><Link className="transition hover:text-accent" to="/account/orders">My orders</Link></li>
            <li><a className="transition hover:text-accent" href="/api/docs" target="_blank" rel="noreferrer">API docs</a></li>
          </ul>
        </div>
        <div>
          <p className="text-xs font-semibold tracking-widest text-muted uppercase">Pit wall briefing</p>
          <p className="mt-3 mb-3 text-sm text-muted">New acquisitions, before the grid hears about them.</p>
          <NewsletterForm />
        </div>
      </div>
      {/* Honeypot: hidden from humans and assistive tech, but link-following
          scrapers fetch it. Any request to /api/special-offers is near-certainly
          automated. Off-screen (not display:none — some bots skip that). */}
      <a
        href="/api/special-offers"
        aria-hidden="true"
        tabIndex={-1}
        className="pointer-events-none absolute left-[-9999px] h-px w-px overflow-hidden opacity-0"
      >
        Members-only special offers
      </a>
      <div className="border-t border-line/70 py-5 text-center text-xs text-muted">
        © {new Date().getFullYear()} Parc Fermé — demo environment only · photography via Wikimedia Commons (see sources.json)
        <span className="mt-1 block text-[10px] text-muted/50">
          build {__BUILD_TIME__.slice(0, 16).replace('T', ' ')} UTC
        </span>
      </div>
    </footer>
  );
}

export function Layout() {
  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="flex-1">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}
