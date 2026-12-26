import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { TITLE_SUFFIX } from './seoCopy';

function setMeta(selector: string, attr: string, key: string, content: string) {
  let el = document.head.querySelector<HTMLElement>(selector);
  if (!el) {
    el = document.createElement(selector.startsWith('link') ? 'link' : 'meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute(selector.startsWith('link') ? 'href' : 'content', content);
}

const removeMeta = (selector: string) => document.head.querySelector(selector)?.remove();

/** Absolute URL for a media path (structured data and social previews need absolute URLs). */
export function absoluteUrl(url: string | undefined | null): string {
  if (!url) return '';
  try {
    return new URL(url, window.location.origin).href;
  } catch {
    return '';
  }
}

export type SeoOptions = {
  /** Share image for Open Graph / Twitter cards (relative or absolute). */
  image?: string;
  /** Open Graph type: 'product' on product pages, 'website' otherwise. */
  type?: 'website' | 'product';
  /** schema.org JSON-LD for this page (null/undefined = none). Only real data — never invented. */
  jsonLd?: Record<string, unknown> | null;
  /** Keeps private pages (account, checkout, order tracking) out of search results. */
  noindex?: boolean;
  /** The title is already complete (homepage): no " | CELIBERY" suffix. */
  fullTitle?: boolean;
  /** Kept on the canonical URL: only "?page=N" on listings (filters and sorting are dropped). */
  canonicalQuery?: string;
};

/** Share image for pages without their own picture (same as the server render). */
const DEFAULT_SHARE_IMAGE = '/brand/celibery-logo-480.png';

const LD_ID = 'celibery-page-ld';
/**
 * The site's public address for canonical/hreflang/og:url. Crawlers get a server-rendered page whose
 * canonical uses the configured production domain (PUBLIC_SITE_URL); keep that domain after the app
 * takes over, so a page opened on a temporary host never declares the temporary host canonical.
 */
const SITE_ORIGIN = (() => {
  if (typeof document === 'undefined') return '';
  try {
    const ssr = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
    return ssr ? new URL(ssr).origin : window.location.origin;
  } catch {
    return window.location.origin;
  }
})();
/** The page the server rendered for crawlers (modules/seo/prerender.ts): its extra head tags stay for it only. */
const FIRST_PATH = (() => {
  if (typeof document === 'undefined') return '';
  // "/" shows the Arabic homepage, whose own address (/ar) is in the canonical link.
  const ssr = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
  try {
    return ssr ? new URL(ssr).pathname : window.location.pathname;
  } catch {
    return window.location.pathname;
  }
})();

/** Sets title, description, canonical, hreflang alternates, social preview tags and structured data. */
export function useSeo(title: string, description?: string, opts: SeoOptions = {}) {
  const { pathname } = useLocation();
  const { image, type = 'website', noindex = false, fullTitle: complete = false, canonicalQuery = '' } = opts;
  const ld = opts.jsonLd ? JSON.stringify(opts.jsonLd) : '';
  useEffect(() => {
    const fullTitle = title ? (complete ? title : `${title}${TITLE_SUFFIX}`) : 'CELIBERY International';
    document.title = fullTitle;
    if (description) setMeta('meta[name="description"]', 'name', 'description', description.slice(0, 160));
    const origin = SITE_ORIGIN || window.location.origin;
    const rest = pathname.replace(/^\/(ar|en)(?=\/|$)/, '');
    const lang = pathname.startsWith('/en') ? 'en' : 'ar';
    setMeta('link[rel="canonical"]', 'rel', 'canonical', origin + pathname + canonicalQuery);
    // Server-rendered structured data describes the first page only; drop it after in-app navigation.
    if (pathname !== FIRST_PATH) document.head.querySelectorAll('[data-ssr]').forEach((el) => el.remove());
    for (const [l, hreflang] of [
      ['ar', 'ar-SA'],
      ['en', 'en-SA'],
      ['ar', 'x-default'], // Arabic is the default language
    ]) {
      let link = document.head.querySelector<HTMLLinkElement>(`link[hreflang="${hreflang}"]`);
      if (!link) {
        link = document.createElement('link');
        link.rel = 'alternate';
        link.hreflang = hreflang;
        document.head.appendChild(link);
      }
      link.href = `${origin}/${l}${rest}${canonicalQuery}`;
    }

    // Social previews (WhatsApp, X, Snapchat, iMessage…).
    setMeta('meta[property="og:site_name"]', 'property', 'og:site_name', 'CELIBERY International');
    setMeta('meta[property="og:title"]', 'property', 'og:title', fullTitle);
    setMeta('meta[property="og:type"]', 'property', 'og:type', type);
    setMeta('meta[property="og:url"]', 'property', 'og:url', origin + pathname + canonicalQuery);
    setMeta('meta[property="og:locale"]', 'property', 'og:locale', lang === 'ar' ? 'ar_SA' : 'en_SA');
    if (description) setMeta('meta[property="og:description"]', 'property', 'og:description', description.slice(0, 200));
    else removeMeta('meta[property="og:description"]');
    const own = absoluteUrl(image);
    const img = own || (noindex ? '' : absoluteUrl(DEFAULT_SHARE_IMAGE));
    if (img) {
      setMeta('meta[property="og:image"]', 'property', 'og:image', img);
      setMeta('meta[property="og:image:alt"]', 'property', 'og:image:alt', title || 'CELIBERY International');
    } else {
      removeMeta('meta[property="og:image"]');
      removeMeta('meta[property="og:image:alt"]');
    }
    setMeta('meta[name="twitter:card"]', 'name', 'twitter:card', own ? 'summary_large_image' : 'summary');
    setMeta('meta[name="twitter:title"]', 'name', 'twitter:title', fullTitle);
    if (description) setMeta('meta[name="twitter:description"]', 'name', 'twitter:description', description.slice(0, 200));
    else removeMeta('meta[name="twitter:description"]');

    if (noindex) setMeta('meta[name="robots"]', 'name', 'robots', 'noindex, follow');
    else removeMeta('meta[name="robots"]');

    let script = document.getElementById(LD_ID);
    // On the page the server rendered, its structured data (same data, plus breadcrumbs) is already in
    // the head: adding the app's copy would describe the same product twice.
    const serverLd = pathname === FIRST_PATH && document.getElementById('celibery-ssr-ld');
    if (ld && !serverLd) {
      if (!script) {
        script = document.createElement('script');
        script.id = LD_ID;
        script.setAttribute('type', 'application/ld+json');
        document.head.appendChild(script);
      }
      // JSON.stringify output cannot close the script element once "<" is escaped.
      script.textContent = ld.replace(/</g, '\\u003c');
    } else script?.remove();
  }, [title, description, pathname, image, type, ld, noindex, complete, canonicalQuery]);
}
