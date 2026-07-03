// localStorage with an in-memory fallback (test environments, private browsing).
function createStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.getItem('__probe__');
      return localStorage;
    }
  } catch {
    // fall through to memory storage
  }
  const mem = new Map<string, string>();
  return {
    getItem: (key) => mem.get(key) ?? null,
    setItem: (key, value) => void mem.set(key, value),
    removeItem: (key) => void mem.delete(key),
  };
}

export const storage = createStorage();

// Recently-viewed products (client-only, for the homepage ticker). Most-recent
// first, deduped by slug, capped so the list stays small.
import type { RecentProduct } from './types';

const RECENT_KEY = 'ao_recent';
const RECENT_MAX = 8;

export function getRecentlyViewed(): RecentProduct[] {
  try {
    const raw = storage.getItem(RECENT_KEY);
    return raw ? (JSON.parse(raw) as RecentProduct[]) : [];
  } catch {
    return [];
  }
}

export function pushRecentlyViewed(item: RecentProduct): void {
  try {
    const next = [item, ...getRecentlyViewed().filter((p) => p.slug !== item.slug)].slice(0, RECENT_MAX);
    storage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // storage unavailable — recently-viewed is best-effort
  }
}
