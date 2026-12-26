import { listPublishedPosts, getPublishedPost } from '../blog/blog.service';
import * as catalog from '../catalog/catalog.service';
import { productListQuery } from '../catalog/catalog.schemas';
import { renderPolicyPage } from '../catalog/policy-vars';
import { publicFaqPage } from '../faq/faq.service';
import { Page } from '../../models';

/**
 * The API answers a storefront page asks for first, written into the server-rendered page as JSON.
 * The app reads them at start (client/src/lib/hooks.ts) and draws the page at once in place of the
 * HTML, instead of showing a loading state over text that was already on screen.
 *
 * Paths and answers must equal what the app requests (client/src/lib/prefetch.ts → apiPathsFor) and
 * what the public routes return; everything here is public and the same for every visitor.
 */
type Answer = { data: unknown; meta?: Record<string, unknown> };

async function listing(lang: 'ar' | 'en', by: { category?: string; collection?: string }): Promise<[string, Answer]> {
  const u = new URLSearchParams();
  if (by.category) u.set('category', by.category);
  if (by.collection) u.set('collection', by.collection);
  u.set('lang', lang);
  u.set('limit', '24');
  const r = await catalog.listProducts(productListQuery.parse(Object.fromEntries(u)));
  return [`/api/products?${u.toString()}`, { data: r.items, meta: { total: r.total, page: r.page, pages: r.pages, category: r.category } }];
}

async function answersFor(lang: 'ar' | 'en', rest: string): Promise<[string, Answer][]> {
  const one = async (path: string, load: () => Promise<unknown>): Promise<[string, Answer]> => [path, { data: await load() }];
  if (rest === '/shop') return [await listing(lang, {})];
  if (rest === '/bundles') return Promise.all([one('/api/collections/bundles', () => catalog.collectionWithProducts('bundles')), listing(lang, { collection: 'bundles' })]);
  if (rest === '/faq') return [await one('/api/faq', publicFaqPage)];
  if (rest === '/blog') {
    const { items, ...meta } = await listPublishedPosts(1, 48);
    return [['/api/blog?limit=48', { data: items, meta }]];
  }
  const m = /^\/(p|c|collection|campaign|blog|page)\/([a-z0-9-]{1,100})$/.exec(rest);
  if (!m) return [];
  const [, kind, slug] = m;
  switch (kind) {
    case 'p': return [await one(`/api/products/${slug}`, () => catalog.getProduct(slug))];
    case 'c': return Promise.all([one(`/api/categories/${slug}`, () => catalog.getCategory(slug)), listing(lang, { category: slug })]);
    case 'collection': return Promise.all([one(`/api/collections/${slug}`, () => catalog.collectionWithProducts(slug)), listing(lang, { collection: slug })]);
    case 'campaign': return [await one(`/api/campaigns/${slug}`, () => catalog.getCampaign(slug))];
    case 'blog': return [await one(`/api/blog/${slug}`, () => getPublishedPost(slug))];
    default: {
      const page = await Page.findOne({ slug }).select('slug title body status approvedAt updatedAt').lean();
      return page ? [await one(`/api/pages/${slug}`, () => renderPolicyPage(page))] : [];
    }
  }
}

export async function pageDataTag(lang: 'ar' | 'en', rest: string): Promise<string> {
  try {
    const [settings, categories, own] = await Promise.all([catalog.publicSettings(), catalog.listCategories(), answersFor(lang, rest).catch(() => [] as [string, Answer][])]);
    const answers = Object.fromEntries([['/api/settings/public', { data: settings }], ['/api/categories', { data: categories }], ...own]);
    // Not run as a script, so the Content Security Policy allows it. "<" is escaped: stored text cannot close the tag.
    return `<script type="application/json" id="celibery-page-data">${JSON.stringify(answers).replace(/</g, '\\u003c')}</script>`;
  } catch {
    return ''; // the app asks the API as usual
  }
}
