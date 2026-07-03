import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { getErrorMessage } from '../lib/errors';
import { formatDate } from '../lib/format';
import type { PostSummary } from '../lib/types';
import { ErrorState, ProductCardSkeleton } from '../components/ui';

export function Journal() {
  const [posts, setPosts] = useState<PostSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
    api<{ items: PostSummary[] }>('/posts')
      .then((res) => setPosts(res.items))
      .catch((err) => setError(getErrorMessage(err, 'Could not load Paddock Notes')));
  }, []);

  if (error) return <ErrorState message={error} />;

  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
      <header className="mb-10">
        <p className="text-xs font-semibold tracking-widest text-muted uppercase">Paddock Notes</p>
        <h1 className="font-display mt-2 text-3xl md:text-4xl">From the garage</h1>
        <p className="mt-3 max-w-2xl text-muted">
          Authentication, provenance and the craft of displaying motorsport history — notes from
          the people who catalogue it.
        </p>
      </header>

      {!posts ? (
        <div className="grid gap-8 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => <ProductCardSkeleton key={i} />)}
        </div>
      ) : (
        <div className="grid gap-8 md:grid-cols-2">
          {posts.map((p) => (
            <Link
              key={p.slug}
              to={`/journal/${p.slug}`}
              className="group animate-fade-up overflow-hidden rounded-2xl bg-panel shadow-sm transition hover:shadow-md"
            >
              {p.image && (
                <div className="aspect-[16/9] overflow-hidden">
                  <img src={p.image} alt="" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" loading="lazy" />
                </div>
              )}
              <div className="p-6">
                <div className="flex items-center gap-2 text-xs text-muted">
                  <span className="rounded-full bg-graphite px-2 py-0.5 font-medium text-snow">{p.tag}</span>
                  <span>{formatDate(p.publishedAt)}</span>
                </div>
                <h2 className="font-display mt-3 text-xl leading-snug transition group-hover:text-accent">{p.title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-muted">{p.excerpt}</p>
                <p className="mt-4 text-xs text-muted">By {p.author}</p>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
