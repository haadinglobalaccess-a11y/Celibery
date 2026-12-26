import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, get } from './api';
import { isFresh, isPublicPath, loadPublic, peekPublic, seedPublic, type ApiResult } from './swr';

type State<T> = { data: T | null; error: ApiError | null; loading: boolean };

/** Fetches JSON for a path; re-fetches when the path changes. Pass null to skip. */
export function useApi<T>(path: string | null) {
  // Public catalogue paths start from the in-memory copy (lib/swr.ts) when there is one.
  const [state, setState] = useState<State<T>>(() => {
    const hit = path && isPublicPath(path) ? peekPublic<T>(path) : undefined;
    return hit ? { data: hit.data, error: null, loading: false } : { data: null, error: null, loading: Boolean(path) };
  });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!path) {
      setState({ data: null, error: null, loading: false });
      return;
    }
    if (isPublicPath(path)) {
      let alive = true;
      const hit = peekPublic<T>(path);
      if (hit) setState((s) => (s.data === hit.data && !s.loading && !s.error ? s : { data: hit.data, error: null, loading: false }));
      else setState((s) => ({ data: s.data, error: null, loading: true }));
      // A fresh copy is used as it is; an older one is refreshed in the background (reload() always refreshes).
      if (hit && isFresh(path) && nonce === 0) return () => void (alive = false);
      loadPublic<T>(path)
        .then((res) => {
          if (!alive) return;
          setState((s) => (s.data === res.data && !s.loading && !s.error ? s : { data: res.data, error: null, loading: false }));
        })
        .catch((error) => {
          // With a copy on screen a failed refresh is not an error state.
          if (alive && !hit) setState({ data: null, error: error as ApiError, loading: false });
        });
      return () => void (alive = false);
    }
    const ctrl = new AbortController();
    setState((s) => ({ data: s.data, error: null, loading: true }));
    get<T>(path, ctrl.signal)
      .then((data) => setState({ data, error: null, loading: false }))
      .catch((error) => {
        if ((error as Error).name === 'AbortError') return;
        setState({ data: null, error: error as ApiError, loading: false });
      });
    return () => ctrl.abort();
  }, [path, nonce]);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, reload };
}

/** Module-level cache for data shared by many components (home payload, settings). */
const cache = new Map<string, Promise<unknown>>();
export function cachedGet<T>(path: string): Promise<T> {
  if (!cache.has(path)) {
    const p = get<T>(path).catch((e) => {
      cache.delete(path);
      throw e;
    });
    cache.set(path, p);
  }
  return cache.get(path) as Promise<T>;
}
/**
 * Payloads the server put in the page as JSON data blocks (server/src/modules/seo/hero-preload.ts):
 * the first visit renders the homepage without waiting for /api/home after the JavaScript loads.
 * Read once, at start; later navigations fetch as usual.
 */
const INLINE: Record<string, string> = { '/api/home': 'celibery-home-data' };
const inlineData = new Map<string, { data: unknown; json: string }>();
if (typeof document !== 'undefined') {
  for (const [path, id] of Object.entries(INLINE)) {
    const el = document.getElementById(id);
    if (!el?.textContent) continue;
    try {
      const data = JSON.parse(el.textContent) as unknown;
      inlineData.set(path, { data, json: JSON.stringify(data) });
      cache.set(path, Promise.resolve(data));
    } catch {
      /* a damaged block: the page loads the data from the API instead */
    }
    el.remove();
  }
}

/**
 * The first page's own API answers (server/src/modules/seo/page-data.ts), keyed by path. Catalogue
 * paths go to the shared public cache; settings and the category list are read through `cachedGet`.
 */
if (typeof document !== 'undefined') {
  const el = document.getElementById('celibery-page-data');
  if (el?.textContent) {
    try {
      const answers = JSON.parse(el.textContent) as Record<string, ApiResult<unknown>>;
      for (const [path, res] of Object.entries(answers)) {
        seedPublic(path, res);
        if (path === '/api/settings/public' || path === '/api/categories') {
          inlineData.set(path, { data: res.data, json: JSON.stringify(res.data) });
          cache.set(path, Promise.resolve(res.data));
        }
      }
    } catch {
      /* a damaged block: the page loads its data from the API instead */
    }
  }
  el?.remove();
}

/** A payload that came with the page (undefined when it did not). */
export const inlinePayload = <T>(path: string) => inlineData.get(path)?.data as T | undefined;

export function invalidateCache(path?: string) {
  if (path) cache.delete(path);
  else cache.clear();
}

/**
 * Device snapshot of a public payload (no visitor data): a repeat visit renders at once from the last
 * copy while the fresh one loads, instead of waiting for the network (measured 28 Nov 2026: the
 * homepage waited 0.6–2 s for /api/home on every visit). Snapshots older than SNAPSHOT_MAX_AGE_MS
 * are ignored, and the fresh copy always replaces the snapshot when it differs.
 */
const SNAPSHOT_MAX_AGE_MS = 7 * 24 * 3600_000;
const snapshotKey = (key: string) => `celibery.snapshot.${key}.v1`;
function readPayloadSnapshot<T>(key: string): { data: T; json: string } | null {
  try {
    const raw = localStorage.getItem(snapshotKey(key));
    if (!raw) return null;
    const { at, json } = JSON.parse(raw) as { at: number; json: string };
    if (!at || Date.now() - at > SNAPSHOT_MAX_AGE_MS) return null;
    return { data: JSON.parse(json) as T, json };
  } catch {
    return null;
  }
}
function writePayloadSnapshot(key: string, json: string) {
  try {
    localStorage.setItem(snapshotKey(key), JSON.stringify({ at: Date.now(), json }));
  } catch {
    /* storage full or blocked: the snapshot is only a first-paint shortcut */
  }
}

export function useCached<T>(path: string, opts: { snapshot?: string } = {}) {
  const snapKey = opts.snapshot;
  // Read once per mount: the snapshot's text is kept to compare with the fresh payload.
  const [initial] = useState(() => (inlineData.get(path) as { data: T; json: string } | undefined) ?? (snapKey ? readPayloadSnapshot<T>(snapKey) : null));
  const [data, setData] = useState<T | null>(initial?.data ?? null);
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    let alive = true;
    cachedGet<T>(path)
      .then((d) => {
        if (!alive) return;
        if (snapKey) {
          const json = JSON.stringify(d);
          writePayloadSnapshot(snapKey, json);
          // Unchanged since the snapshot: keep the rendered object, so nothing restarts (hero, motion).
          if (initial && json === initial.json) return;
        }
        setData(d);
      })
      .catch((e) => {
        // With a snapshot on screen a failed refresh is not an error page.
        if (alive && !initial) setError(e);
      });
    return () => {
      alive = false;
    };
  }, [path, snapKey, initial]);
  return { data, error, loading: !data && !error };
}

/**
 * Scroll-triggered animation that replays on every entry, scrolling down or up.
 *
 * `className` is added when the element enters (with the section's own `enter` options, so each
 * animation starts exactly where it always did) and removed only once the element is completely
 * outside the viewport. The gap between the two points means an element resting at the edge of the
 * screen never toggles back and forth, and the reset happens out of sight, so the CSS transitions
 * replay unchanged on the next entry.
 */
export function createReplayObserver(className: string, enter: IntersectionObserverInit) {
  const enterIo = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) e.target.classList.add(className);
  }, enter);
  const exitIo = new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (!e.isIntersecting) e.target.classList.remove(className);
    },
    { threshold: 0 },
  );
  return {
    observe(el: Element) {
      enterIo.observe(el);
      exitIo.observe(el);
    },
    unobserve(el: Element) {
      enterIo.unobserve(el);
      exitIo.unobserve(el);
    },
    disconnect() {
      enterIo.disconnect();
      exitIo.disconnect();
    },
  };
}

/** Adds .is-visible when an element scrolls into view (balanced animation, Q6) — on every entry. */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.classList.add('is-visible');
      return;
    }
    const io = createReplayObserver('is-visible', { rootMargin: '0px 0px -10% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}
