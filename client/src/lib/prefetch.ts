import { cachedGet } from './hooks';
import { listingPath, prefetchPublic } from './swr';
import type { Category } from './types';

/**
 * Starts loading a page's data before it is opened (29 Nov 2026), into the public cache of lib/swr.ts:
 *
 *  - intent: the moment a visitor touches, focuses or hovers (65 ms) a link to a product, category,
 *    collection, shop, FAQ, blog or policy page, its API data is requested; the click arrives a few
 *    hundred milliseconds later and the page renders from that copy;
 *  - idle: once the first page has loaded and the browser is idle, the shop listing and every
 *    category listing are fetched (small JSON answered from the server's public cache), so opening
 *    them from the menu or the homepage is instant.
 *
 * Skipped with Data Saver or on 2G connections. Public catalogue data only (lib/swr.ts isPublicPath).
 */
type Conn = { saveData?: boolean; effectiveType?: string };
const slowOrSaving = () => {
  const c = (navigator as Navigator & { connection?: Conn }).connection;
  return Boolean(c?.saveData || (c?.effectiveType && /(^|-)2g$/.test(c.effectiveType)));
};

/** API paths a storefront URL will request first. */
export function apiPathsFor(href: string): string[] {
  let u: URL;
  try {
    u = new URL(href, window.location.origin);
  } catch {
    return [];
  }
  if (u.origin !== window.location.origin) return [];
  const m = /^\/(ar|en)(?:\/(.*?))?\/?$/.exec(u.pathname);
  if (!m) return [];
  const lang = m[1];
  const rest = m[2] ?? '';
  // Only plain links: a listing with filters/sort in its query string is requested by the page itself.
  const plain = !u.search;
  let r: RegExpExecArray | null;
  if ((r = /^p\/([^/]+)$/.exec(rest))) return [`/api/products/${r[1]}`];
  if ((r = /^c\/([^/]+)$/.exec(rest))) return plain ? [`/api/categories/${r[1]}`, listingPath({ category: r[1], lang })] : [`/api/categories/${r[1]}`];
  if ((r = /^collection\/([^/]+)$/.exec(rest))) return plain ? [`/api/collections/${r[1]}`, listingPath({ collection: r[1], lang })] : [`/api/collections/${r[1]}`];
  if (rest === 'bundles') return plain ? ['/api/collections/bundles', listingPath({ collection: 'bundles', lang })] : [];
  if (rest === 'shop') return plain ? [listingPath({ lang })] : [];
  if (rest === 'faq') return ['/api/faq'];
  if (rest === 'blog') return ['/api/blog?limit=48'];
  if ((r = /^blog\/([^/]+)$/.exec(rest))) return [`/api/blog/${r[1]}`];
  if ((r = /^page\/([^/]+)$/.exec(rest))) return [`/api/pages/${r[1]}`];
  return [];
}

function prefetchHref(href: string | null) {
  if (!href || slowOrSaving()) return;
  for (const p of apiPathsFor(href)) prefetchPublic(p);
}

const linkFrom = (t: EventTarget | null) => (t instanceof Element ? t.closest('a[href]') : null);

let installed = false;
export function installPrefetch() {
  if (installed || window.location.pathname.startsWith('/admin')) return;
  installed = true;

  // Intent. Touch and keyboard focus fire right before a tap/Enter; hover waits 65 ms so a pointer
  // just passing over links does not request anything.
  document.addEventListener('touchstart', (e) => prefetchHref(linkFrom(e.target)?.getAttribute('href') ?? null), { passive: true, capture: true });
  document.addEventListener('focusin', (e) => prefetchHref(linkFrom(e.target)?.getAttribute('href') ?? null), { capture: true });
  let hoverTimer = 0;
  document.addEventListener(
    'pointerover',
    (e) => {
      if ((e as PointerEvent).pointerType !== 'mouse') return;
      const a = linkFrom(e.target);
      window.clearTimeout(hoverTimer);
      if (a) hoverTimer = window.setTimeout(() => prefetchHref(a.getAttribute('href')), 65);
    },
    { passive: true, capture: true },
  );

  // Idle: the shop and every category listing, after the first page has fully loaded.
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  const warm = () => {
    if (slowOrSaving()) return;
    const lang = /^\/en(\/|$)/.test(window.location.pathname) ? 'en' : 'ar';
    prefetchPublic(listingPath({ lang }));
    cachedGet<Category[]>('/api/categories')
      .then((cats) => {
        for (const c of cats) {
          prefetchPublic(`/api/categories/${c.slug}`);
          prefetchPublic(listingPath({ category: c.slug, lang }));
        }
      })
      .catch(() => undefined);
  };
  // The homepage motion keeps the main thread busy, so idle time may never come: cap the wait at 1 s.
  const start = () => window.setTimeout(() => (idle ? idle(warm, { timeout: 1000 }) : warm()), 1000);
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
