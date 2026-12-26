import { api } from './api';

/**
 * In-memory stale-while-revalidate cache for PUBLIC catalogue reads (29 Nov 2026).
 *
 * Measured on the live site: every page opened in the app (shop, category, product, FAQ, blog, policy)
 * waited 0.55-1.4 s for its API data, also when the visitor came back to a page seen a moment earlier.
 * With this cache a page seen (or prefetched, lib/prefetch.ts) before renders at once; a copy older
 * than FRESH_MS is shown immediately and refreshed in the background, and the screen only updates
 * when the data actually changed.
 *
 * Only public, visitor-independent catalogue paths are cached. Never: anything under /api/me, orders,
 * cart quotes, checkout, auth, admin, or a visitor's own review (/reviews/mine). Prices and stock are
 * always re-checked by the server at checkout.
 */
const PUBLIC = /^\/api\/(products|categories|collections|campaigns|blog|faq|pages)(\/|\?|$)/;
const PERSONAL = /\/mine(\/|\?|$)/;
export const isPublicPath = (path: string) => PUBLIC.test(path) && !PERSONAL.test(path);

/** A copy younger than this is used without asking the server again. */
const FRESH_MS = 30_000;
const MAX_ENTRIES = 120;

export type ApiResult<T> = { data: T; meta?: Record<string, unknown> };
type Entry = { at: number; res: ApiResult<unknown>; json: string };
const store = new Map<string, Entry>();
const inflight = new Map<string, Promise<ApiResult<unknown>>>();

/**
 * Answers the server put in the page itself (server/src/modules/seo/page-data.ts), so the first screen
 * renders at once from the same data as the server-rendered HTML it replaces. Stored as an old copy:
 * shown immediately and checked once against the API in the background.
 */
export function seedPublic(path: string, res: ApiResult<unknown>) {
  if (isPublicPath(path)) store.set(path, { at: 0, res, json: JSON.stringify(res) });
}

/** The cached copy of a public path, if any (fresh or not). */
export function peekPublic<T>(path: string): ApiResult<T> | undefined {
  return store.get(path)?.res as ApiResult<T> | undefined;
}

export function isFresh(path: string) {
  const e = store.get(path);
  return Boolean(e && Date.now() - e.at < FRESH_MS);
}

/**
 * Loads a public path (shared by every caller asking at the same time). When the answer equals the
 * cached copy, the cached object itself is returned, so callers can skip a re-render with `!==`.
 */
export function loadPublic<T>(path: string): Promise<ApiResult<T>> {
  const running = inflight.get(path);
  if (running) return running as Promise<ApiResult<T>>;
  const p = api<T>(path)
    .then((res) => {
      const json = JSON.stringify(res);
      const prev = store.get(path);
      const value = prev && prev.json === json ? prev.res : res;
      store.delete(path); // re-insert: most recently used last
      store.set(path, { at: Date.now(), res: value, json });
      if (store.size > MAX_ENTRIES) store.delete(store.keys().next().value as string);
      return value as ApiResult<T>;
    })
    .finally(() => inflight.delete(path));
  inflight.set(path, p as Promise<ApiResult<unknown>>);
  return p;
}

/** Warms the cache for a public path unless a fresh copy or a request is already there. */
export function prefetchPublic(path: string) {
  if (!isPublicPath(path) || isFresh(path) || inflight.has(path)) return;
  void loadPublic(path).catch(() => undefined);
}

/** Paths of a product listing exactly as the Shop page requests them (keep in sync with pages/Shop.tsx). */
export const listingPath = (o: { category?: string; collection?: string; lang: string }) => {
  const u = new URLSearchParams();
  if (o.category) u.set('category', o.category);
  if (o.collection) u.set('collection', o.collection);
  u.set('lang', o.lang);
  u.set('limit', '24');
  return `/api/products?${u.toString()}`;
};
