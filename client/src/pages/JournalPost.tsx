import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { formatDate } from '../lib/format';
import type { Post } from '../lib/types';
import { EmptyState, Spinner } from '../components/ui';

export function JournalPost() {
  const { slug } = useParams();
  const [post, setPost] = useState<Post | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');

  useEffect(() => {
    setState('loading');
    window.scrollTo(0, 0);
    api<{ post: Post }>(`/posts/${slug}`)
      .then((res) => {
        setPost(res.post);
        setState('ready');
      })
      .catch((err) => setState(err instanceof ApiError && err.status === 404 ? 'missing' : 'missing'));
  }, [slug]);

  if (state === 'loading') {
    return (
      <div className="flex justify-center py-32 text-accent">
        <Spinner className="h-8 w-8" />
      </div>
    );
  }

  if (state === 'missing' || !post) {
    return (
      <EmptyState
        title="Note not found"
        body="This entry may have been retired from the archive."
        action={
          <Link to="/journal" className="rounded-full bg-snow px-6 py-2.5 text-sm font-medium text-carbon transition hover:bg-accent">
            Back to Paddock Notes
          </Link>
        }
      />
    );
  }

  return (
    <article className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
      <nav className="mb-6 text-sm text-muted" aria-label="Breadcrumb">
        <Link to="/" className="hover:text-accent">Home</Link>
        <span className="mx-2">/</span>
        <Link to="/journal" className="hover:text-accent">Paddock Notes</Link>
      </nav>

      <div className="flex items-center gap-2 text-xs text-muted">
        <span className="rounded-full bg-graphite px-2 py-0.5 font-medium text-snow">{post.tag}</span>
        <span>{formatDate(post.publishedAt)}</span>
      </div>
      <h1 className="font-display mt-3 text-3xl leading-tight md:text-4xl">{post.title}</h1>
      <p className="mt-2 text-sm text-muted">By {post.author}</p>

      {post.image && (
        <img src={post.image} alt="" className="mt-6 aspect-[16/9] w-full rounded-2xl object-cover" />
      )}

      <div className="mt-8 space-y-5 text-lg leading-relaxed text-snow/90">
        {post.body.split('\n\n').map((para, i) => (
          <p key={i}>{para}</p>
        ))}
      </div>

      <div className="mt-12 border-t border-line/60 pt-6">
        <Link to="/journal" className="text-sm text-accent hover:underline">← More from Paddock Notes</Link>
      </div>
    </article>
  );
}
