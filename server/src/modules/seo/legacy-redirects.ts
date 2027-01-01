import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { databaseReady } from '../../db/connect';
import { BlogPost, Category, Page, Product, ProductCollection } from '../../models';

/**
 * Permanent (301) server redirects from the old Shopify store's URLs to the new storefront, so
 * search engines move the old pages' rankings and links to the right new pages at domain cutover.
 *
 * The old store was English (`<html lang="en">`), so its URLs go to the English pages. A target is
 * used only when it exists here and is public; an old URL with no matching page answers 404 rather
 * than a redirect to the homepage (which Google treats as a soft 404). While the database is down
 * the best guess is sent as a temporary 302, so nothing permanent is decided without the check.
 *
 * URL inventory this covers: docs/seo/URL_INVENTORY.csv (Shopify sitemaps, 2026-12-03).
 */

const LANG = 'en';
const SLUG = /^[a-z0-9][a-z0-9-]{0,199}$/;

/** Shopify pages and policies whose new home has a different address. */
const FIXED: Record<string, string> = {
  '/collections': '/shop',
  '/collections/all': '/shop',
  '/collections/frontpage': '',
  '/collections/packages': '/bundles',
  '/products': '/shop',
  '/pages/home': '',
  '/pages/about-us': '/about',
  '/pages/about': '/about',
  '/pages/contact': '/contact',
  '/pages/contact-us': '/contact',
  '/pages/faq': '/faq',
  '/blogs/news': '/blog',
  '/policies/privacy-policy': '/page/privacy',
  '/policies/refund-policy': '/page/refunds',
  '/policies/shipping-policy': '/page/shipping',
  '/policies/terms-of-service': '/page/terms',
  '/search': '/search',
  '/cart': '/cart',
  '/account': '/account',
  '/account/login': '/login',
  '/account/register': '/register',
};

type Target = { to: string | null; guess?: string };

/** Model code in an old product handle: "cel-101-anc-…", "celibery-ce-06-50000mah-…", "cel096…" → "cel101", "ce06", "cel096". */
const MODEL_IN_HANDLE = /(?:^|[^a-z0-9])(cel?)-?(\d{2,4}[a-z]{0,2})(?=[^a-z0-9]|$)/i;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Category for an old product that is no longer sold, from words in its handle (English or Arabic).
 * Measured 23 Dec 2026: Google reported old Shopify product URLs as 404 because their handles
 * (e.g. "cel-104-بنك-طاقة-10000…") differ from the new slugs. Order matters: a "car charger" is a car
 * essential, a "power bank with cables" is a power bank.
 */
const CATEGORY_WORDS: [RegExp, string][] = [
  [/(?:^|-)(?:kit|bundle|set)(?:-|$)|مجموعة/, '/bundles'], // gift sets and travel kits: the bundles page
  [/extension|socket|power-?strip/, 'tech-essentials'],
  [/power-?bank|powerbank|باور|بنك-طاقة|\d{4,5}-?mah/, 'power-banks'],
  [/(?:^|-)car(?:-|$)|سيار/, 'car-essentials'],
  [/cable|lightning|لايتنينج|otg|وصلة|كابل/, 'cables'],
  [/headphone|earphone|earbud|سماع|speaker|مكبر/, 'headphones'],
  [/charger|adapter|(?:^|-)gan(?:-|$)|شاحن|محول/, 'charging-adapters'],
  [/mouse|trimmer|shaver|ماكينة|ماوس/, 'tech-essentials'],
];

async function productTarget(handle: string): Promise<string | null> {
  if (SLUG.test(handle) && (await Product.exists({ slug: handle, status: 'active' }))) return `/p/${handle}`;
  const code = MODEL_IN_HANDLE.exec(handle);
  if (code) {
    const want = norm(code[1] + code[2]);
    const products = await Product.find({ status: 'active', model: { $exists: true, $ne: '' } }).select('slug model').lean();
    const hit = products.find((x) => norm(String(x.model ?? '')) === want);
    if (hit) return `/p/${hit.slug}`;
  }
  const words = CATEGORY_WORDS.find(([re]) => re.test(handle));
  if (!words) return null;
  if (words[1].startsWith('/')) return words[1];
  return (await Category.exists({ slug: words[1], active: { $ne: false } })) ? `/c/${words[1]}` : null;
}

async function resolve(p: string): Promise<Target> {
  const fixed = FIXED[p];
  if (fixed !== undefined) return { to: fixed };
  // Shopify product URLs: /products/<handle> and /collections/<any>/products/<handle>.
  let m = /^\/(?:collections\/[^/]+\/)?products\/([^/]+)$/.exec(p);
  if (m) {
    let handle = m[1];
    try {
      handle = decodeURIComponent(handle);
    } catch {
      return { to: null };
    }
    if (handle.length > 400) return { to: null };
    if (!databaseReady()) return SLUG.test(handle) ? { to: null, guess: `/p/${handle}` } : { to: null };
    return { to: await productTarget(handle) };
  }
  m = /^\/collections\/([^/]+)$/.exec(p);
  if (m) {
    const slug = m[1];
    if (!SLUG.test(slug)) return { to: null };
    if (!databaseReady()) return { to: null, guess: `/c/${slug}` };
    if (await Category.exists({ slug, active: { $ne: false } })) return { to: `/c/${slug}` };
    if (await ProductCollection.exists({ slug, active: { $ne: false } })) return { to: slug === 'bundles' ? '/bundles' : `/collection/${slug}` };
    return { to: null };
  }
  m = /^\/blogs\/[^/]+\/([^/]+)$/.exec(p);
  if (m) {
    const slug = m[1];
    if (!SLUG.test(slug)) return { to: null };
    if (!databaseReady()) return { to: null, guess: `/blog/${slug}` };
    return { to: (await BlogPost.exists({ slug, status: 'published' })) ? `/blog/${slug}` : null };
  }
  m = /^\/(?:pages|policies)\/([^/]+)$/.exec(p);
  if (m) {
    const slug = m[1];
    if (!SLUG.test(slug)) return { to: null };
    if (!databaseReady()) return { to: null, guess: `/page/${slug}` };
    return { to: (await Page.exists({ slug, status: 'approved' })) ? `/page/${slug}` : null };
  }
  return { to: null };
}

/** Keeps campaign tags (utm_*) and the search term; drops Shopify-only parameters such as ?variant=. */
function keptQuery(req: Request, target: string) {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query)) {
    if (typeof v !== 'string') continue;
    if (k.startsWith('utm_') || (target === '/search' && k === 'q')) out.set(k, v);
  }
  const s = out.toString();
  return s ? `?${s}` : '';
}

/**
 * A product of this store that is no longer sold (deleted, or its slug changed): /ar|en/p/<slug> answers
 * 301 to the same model's current page, else its category, instead of 404. Measured 2 Jan 2027: Google
 * still showed three removed product pages (CEL20, CEL-106, CEL-222-IP) that now answered 404.
 */
export function removedProductRedirects() {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const m = /^\/(ar|en)\/p\/([a-z0-9][a-z0-9-]{0,199})\/?$/.exec(req.path);
    if (!m || !databaseReady()) return next();
    try {
      if (await Product.exists({ slug: m[2], status: 'active' })) return next();
      const to = await productTarget(m[2]);
      if (!to || to === `/p/${m[2]}`) return next();
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.redirect(301, `/${m[1]}${to}${keptQuery(req, to)}`);
    } catch {
      return next();
    }
  };
}

export const LEGACY_PATHS = /^\/(products|collections|pages|policies|blogs|search$|cart$|account)(\/|$)/;

export function legacyRedirects(clientDir?: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const p = req.path.replace(/\/+$/, '').toLowerCase() || '/';
    if (!LEGACY_PATHS.test(p)) return next();
    try {
      const { to, guess } = await resolve(p);
      if (to !== null) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.redirect(301, `/${LANG}${to}${keptQuery(req, to)}`);
      }
      if (guess) {
        res.setHeader('Cache-Control', 'no-store');
        return res.redirect(302, `/${LANG}${guess}${keptQuery(req, guess)}`);
      }
    } catch {
      return next();
    }
    // An old URL with no page here: a real 404 (the storefront still shows its "not found" page).
    res.status(404);
    res.setHeader('X-Robots-Tag', 'noindex');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300');
    if (clientDir) return res.sendFile(path.join(clientDir, 'index.html'));
    return res.type('text/plain').send('Not found');
  };
}
