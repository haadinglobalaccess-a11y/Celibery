import { databaseReady } from '../../db/connect';
import { AppError } from '../../lib/errors';
import { Page } from '../../models';
import { getPublishedPost } from '../blog/blog.service';
import * as catalog from '../catalog/catalog.service';

/**
 * HTTP status of a storefront address for visitors who get the single-page app (people, not
 * crawlers — crawlers get modules/seo/prerender.ts, which decides the same thing while rendering).
 * The page itself is always the app; only the status line changes, so an unknown address or a
 * removed product answers 404 instead of a misleading 200 ("soft 404").
 *
 * `rest` is the path after /ar or /en, without a trailing slash ('' for the home page).
 * Anything uncertain (database down, unexpected error) answers 200: a wrong 404 is worse than none.
 */

/** Public pages with a fixed address. */
const FIXED = new Set(['', '/shop', '/bundles', '/faq', '/blog', '/about', '/contact', '/support']);

/** Customer and checkout pages: always served (the app handles sign-in), never indexed. */
export const PRIVATE_PATH = /^\/(cart|checkout(\/return)?|track|wishlist|login|register|forgot-password|reset-password|search|support\/ticket|sandbox-pay\/[^/]+|account(\/(orders\/[^/]+|addresses|profile))?)$/;

const SLUG = /^[a-z0-9-]{1,100}$/;

async function exists(find: () => Promise<unknown>): Promise<boolean> {
  try {
    return Boolean(await find());
  } catch (e) {
    if (e instanceof AppError && e.status === 404) return false;
    throw e;
  }
}

export async function spaStatus(rest: string): Promise<200 | 404> {
  if (FIXED.has(rest) || PRIVATE_PATH.test(rest)) return 200;
  const m = /^\/(c|p|collection|page|campaign|blog)\/([^/]+)$/.exec(rest);
  if (!m) return 404;
  const [, kind, slug] = m;
  if (!SLUG.test(slug)) return 404;
  if (!databaseReady()) return 200;
  try {
    const found = await exists(() => {
      switch (kind) {
        case 'p': return catalog.getProduct(slug);
        case 'c': return catalog.getCategory(slug);
        case 'collection': return catalog.collectionWithProducts(slug);
        case 'campaign': return catalog.getCampaign(slug);
        case 'blog': return getPublishedPost(slug);
        default: return Page.exists({ slug }); // drafts are shown too (noindex), as in the app
      }
    });
    return found ? 200 : 404;
  } catch {
    return 200;
  }
}

/** Public sections whose addresses are all lower case (every slug is stored lower case). */
const PUBLIC_SECTION = /^\/(ar|en)(\/(shop|bundles|faq|blog|about|contact|support|c|p|collection|page|campaign)(\/[^/]*)?)?$/i;

/**
 * The one preferred form of a storefront path, or null when it already is: no trailing slash, and
 * lower case for public pages (/EN/Shop/ → /en/shop). Private pages keep their case (order numbers,
 * payment references). One redirect covers both fixes, so there is never a chain.
 */
export function normalizePath(p: string): string | null {
  if (!/^\/(ar|en)(\/|$)/i.test(p)) return null;
  let out = p.length > 1 ? p.replace(/\/+$/, '') : p;
  if (PUBLIC_SECTION.test(out)) out = out.toLowerCase();
  else out = out.replace(/^\/(ar|en)/i, (s) => s.toLowerCase());
  return out !== p ? out : null;
}
