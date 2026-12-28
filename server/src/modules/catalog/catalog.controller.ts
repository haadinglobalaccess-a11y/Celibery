import type { Request, Response } from 'express';
import { env } from '../../config/env';
import { badRequest, conflict, notFound, unprocessable } from '../../lib/errors';
import { randomToken, sha256 } from '../../lib/tokens';
import { emailConfigured, sendEmail } from '../../integrations/notifications';
import { button, layout, paragraphs } from '../../integrations/notifications/templates';
import { ok } from '../../lib/http';
import { q } from '../../middleware/validate';
import { BlogPost, Campaign, Category, NewsletterSubscription, Order, Page, Product, ProductCollection, Review, getSettings } from '../../models';
import { availablePaymentMethods } from '../payments/payment.service';
import * as svc from './catalog.service';
import { productListQuery } from './catalog.schemas';
import { lastPublishedChange, publicFaqPage } from '../faq/faq.service';
import { renderPolicyPage } from './policy-vars';

export async function categories(_req: Request, res: Response) {
  return ok(res, await svc.listCategories());
}

export async function category(req: Request, res: Response) {
  return ok(res, await svc.getCategory(req.params.slug));
}

export async function products(req: Request, res: Response) {
  const query = q(req, productListQuery);
  const result = await svc.listProducts(query);
  return ok(res, result.items, 200, { total: result.total, page: result.page, pages: result.pages, category: result.category });
}

export async function product(req: Request, res: Response) {
  return ok(res, await svc.getProduct(req.params.slug));
}

export async function collection(req: Request, res: Response) {
  return ok(res, await svc.collectionWithProducts(req.params.slug));
}

export async function home(_req: Request, res: Response) {
  // Admin-managed homepage media must be fresh after a save and page refresh.
  res.set('Cache-Control', 'no-store');
  return ok(res, await svc.homePayload());
}

export async function campaign(req: Request, res: Response) {
  return ok(res, await svc.getCampaign(req.params.slug));
}

export async function settings(_req: Request, res: Response) {
  // Revalidated on every load (cheap 304 via ETag) so Admin → Settings changes show after a refresh.
  res.set('Cache-Control', 'no-cache');
  return ok(res, await svc.publicSettings());
}

export async function page(req: Request, res: Response) {
  const p = await Page.findOne({ slug: req.params.slug }).select('slug title body status approvedAt updatedAt').lean();
  if (!p) throw notFound('Page');
  // Placeholders ({{returnWindowDays}}, {{crNumber}}…) are filled from the live settings.
  return ok(res, await renderPolicyPage(p));
}

/**
 * Newsletter sign-up with double opt-in (AB-10): anyone can type any address, so an address is only
 * subscribed after its owner clicks the link we email to it. That proves consent for marketing and
 * means a stranger's address cannot be signed up. If no email provider is configured the
 * confirmation cannot be sent, so the earlier single-step behaviour is kept.
 */
export async function newsletter(req: Request, res: Response) {
  const { email, lang } = req.body as { email: string; lang: 'ar' | 'en' };
  const existing = await NewsletterSubscription.findOne({ email }).select('active').lean();
  if (existing?.active) return ok(res, { subscribed: true, confirmationSent: false }, 201);
  if (!emailConfigured()) {
    await NewsletterSubscription.updateOne({ email }, { $set: { active: true, lang } }, { upsert: true });
    return ok(res, { subscribed: true, confirmationSent: false }, 201);
  }
  const token = randomToken(24);
  await NewsletterSubscription.updateOne({ email }, { $set: { active: false, lang, confirmTokenHash: sha256(token) } }, { upsert: true });
  const link = `${env.PUBLIC_SITE_URL}/${lang}?newsletter_confirm=${token}`;
  void sendEmail(email, newsletterConfirmEmail(lang, link), { template: 'newsletter.confirm' });
  return ok(res, { subscribed: false, confirmationSent: true }, 201);
}

export async function confirmNewsletter(req: Request, res: Response) {
  const sub = await NewsletterSubscription.findOneAndUpdate(
    { confirmTokenHash: sha256(String(req.body.token)) },
    { $set: { active: true, confirmedAt: new Date() }, $unset: { confirmTokenHash: 1 } },
    { new: true },
  ).lean();
  if (!sub) throw badRequest('INVALID_TOKEN', 'This link is invalid or was already used');
  return ok(res, { subscribed: true });
}

function newsletterConfirmEmail(lang: 'ar' | 'en', link: string) {
  const t =
    lang === 'ar'
      ? { subject: 'أكّد اشتراكك في نشرة سيليبري', body: 'طلب أحدهم الاشتراك في نشرة سيليبري بهذا البريد. إن كنت أنت، فأكّد الاشتراك بالضغط على الزر.\n\nإن لم تطلب ذلك فتجاهل هذه الرسالة ولن تصلك أي رسائل.', cta: 'تأكيد الاشتراك' }
      : { subject: 'Confirm your CELIBERY newsletter subscription', body: 'Someone asked to subscribe this address to the CELIBERY newsletter. If it was you, confirm with the button below.\n\nIf it was not you, ignore this email and you will not receive anything.', cta: 'Confirm subscription' };
  return { subject: t.subject, html: layout(lang, `${paragraphs(t.body)}${button(link, t.cta)}`), text: `${t.body}\n\n${t.cta}: ${link}` };
}

export async function productReviews(req: Request, res: Response) {
  const s = await getSettings();
  if (!s?.reviews?.enabled) return ok(res, []);
  const p = await Product.findOne({ slug: req.params.slug }).select('_id').lean();
  if (!p) throw notFound('Product');
  const reviews = await Review.find({ product: p._id, status: 'approved' }).select('rating title body displayName lang createdAt').sort({ createdAt: -1 }).limit(50).lean();
  return ok(res, reviews);
}

/** Verified-purchase reviews only: the customer must have a delivered order containing the product. */
export async function submitReview(req: Request, res: Response) {
  const s = await getSettings();
  if (!s?.reviews?.enabled) throw unprocessable('REVIEWS_DISABLED', 'Reviews are not enabled');
  const p = await Product.findOne({ slug: req.params.slug }).select('_id').lean();
  if (!p) throw notFound('Product');
  const order = await Order.findOne({ customer: req.user!.id, status: 'delivered', 'items.product': p._id }).select('_id').lean();
  if (!order) throw unprocessable('NOT_VERIFIED_PURCHASE', 'Only customers who received this product can review it');
  try {
    const r = await Review.create({ ...req.body, product: p._id, customer: req.user!.id, order: order._id, status: 'pending' });
    return ok(res, { id: r._id, status: r.status }, 201);
  } catch (e) {
    if ((e as { code?: number }).code === 11000) throw conflict('ALREADY_REVIEWED', 'You already reviewed this product');
    throw e;
  }
}

/** User agents of AI assistants / AI search crawlers controlled by Admin → Settings → SEO. */
export const AI_CRAWLERS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'Google-Extended', 'PerplexityBot', 'ClaudeBot', 'Claude-SearchBot', 'anthropic-ai', 'CCBot', 'Applebot-Extended'];

/**
 * robots.txt built from the saved SEO settings (Q37) — replaces the former static file.
 *
 * Pages are never blocked here: private pages (cart, checkout, account, admin) carry noindex, and a
 * crawler must be allowed to fetch them to see it. The public read API stays crawlable because
 * Google renders the storefront with JavaScript and needs its data; only the signed-in API areas
 * are disallowed. API responses carry X-Robots-Tag: noindex (app.ts), so they are never listed.
 */
export function robotsTxt(allowAiCrawlers: boolean, siteUrl: string): string {
  const base = siteUrl.replace(/\/$/, '');
  const privatePaths = ['/api/admin/', '/api/me/', '/api/auth/'];
  const lines = ['# CELIBERY International', 'User-agent: *', 'Allow: /', ...privatePaths.map((p) => `Disallow: ${p}`), ''];
  for (const bot of AI_CRAWLERS) {
    lines.push(`User-agent: ${bot}`);
    if (allowAiCrawlers) lines.push('Allow: /', ...privatePaths.map((p) => `Disallow: ${p}`));
    else lines.push('Disallow: /');
    lines.push('');
  }
  lines.push(`Sitemap: ${base}/sitemap.xml`, '');
  return lines.join('\n');
}

export async function robots(_req: Request, res: Response) {
  const settings = await getSettings();
  res.type('text/plain').setHeader('Cache-Control', 'public, max-age=300');
  res.send(robotsTxt(settings?.seo?.allowAiCrawlers !== false, env.PUBLIC_SITE_URL));
}

type LlmsInput = {
  siteUrl: string;
  storeName: string;
  description: string;
  categories: { slug: string; name: string; productCount: number; description?: string }[];
  campaigns: { slug: string; title: string }[];
  pages: { slug: string; title: string; approved: boolean }[];
  guides?: { slug: string; title: string; excerpt: string }[];
  /** Published FAQ, so assistants can answer store questions from this file alone. */
  faqs?: { question: string; answer: string }[];
  delivery: string;
  payments: string[];
  contact: { email?: string; phone?: string; whatsapp?: string };
};

/** One sentence on what the store is, from its own categories, when no description is saved. */
const llmsSummary = (cats: { name: string; productCount: number }[]) => {
  const names = cats.filter((c) => c.productCount > 0).map((c) => c.name.toLowerCase());
  return names.length ? `Online store in Saudi Arabia for CELIBERY products: ${names.join(', ')}.` : 'Online store in Saudi Arabia.';
};

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** llms.txt (https://llmstxt.org) — a plain summary of the public store for AI assistants (Q37). */
export function llmsTxt(d: LlmsInput): string {
  const base = d.siteUrl.replace(/\/$/, '');
  const out = [`# ${d.storeName}`, '', `> ${d.description || llmsSummary(d.categories)} Arabic is the default language (${base}/ar); English is available at ${base}/en.`, ''];
  if (d.delivery || d.payments.length) {
    out.push('## Buying');
    if (d.delivery) out.push(`- Delivery: ${d.delivery}`);
    if (d.payments.length) out.push(`- Payment methods: ${d.payments.join(', ')}`);
    out.push('');
  }
  if (d.categories.length) {
    out.push('## Shop', ...d.categories.map((c) => `- [${c.name}](${base}/en/c/${c.slug}): ${c.productCount} product${c.productCount === 1 ? '' : 's'}${c.description ? `. ${oneLine(c.description)}` : ''}`), `- [Bundles & Gift Kits](${base}/en/bundles)`, '');
  }
  if (d.campaigns.length) out.push('## Current campaigns', ...d.campaigns.map((c) => `- [${c.title}](${base}/en/campaign/${c.slug})`), '');
  if (d.guides?.length) out.push('## Buying guides', ...d.guides.map((g) => `- [${g.title}](${base}/en/blog/${g.slug}) ([Arabic](${base}/ar/blog/${g.slug}))${g.excerpt ? `: ${g.excerpt}` : ''}`), '');
  if (d.faqs?.length) out.push('## Common questions', ...d.faqs.flatMap((f) => [`### ${oneLine(f.question)}`, oneLine(f.answer), '']));
  if (d.pages.length) out.push('## Policies', ...d.pages.map((p) => `- [${p.title}](${base}/en/page/${p.slug})${p.approved ? '' : ' (draft, pending approval)'}`), '');
  const contact = [d.contact.email && `Email: ${d.contact.email}`, d.contact.phone && `Phone: ${d.contact.phone}`, d.contact.whatsapp && `WhatsApp: +${d.contact.whatsapp.replace(/^\+/, '')}`].filter(Boolean);
  if (contact.length) out.push('## Contact', ...contact.map((c) => `- ${c}`), '');
  out.push('## More', `- [Full product catalogue with prices and specifications](${base}/llms-full.txt)`, `- [FAQ](${base}/en/faq)`, '');
  out.push(`Sitemap: ${base}/sitemap.xml`, '');
  return out.join('\n');
}

type CatalogueProduct = {
  slug: string;
  sku: string;
  model?: string;
  name?: { ar?: string; en?: string };
  shortDescription?: { ar?: string; en?: string };
  price: number;
  compareAtPrice?: number | null;
  stock: number;
  category?: unknown;
  specs?: { label?: { en?: string; ar?: string }; value?: { en?: string; ar?: string } }[];
  attributes?: { capacityMah?: number | null; powerW?: number | null; connectors?: string[] };
  dataSource?: string;
};

/**
 * llms-full.txt — the complete public catalogue in plain Markdown for AI assistants and AI search
 * (GEO): every active product with its English and Arabic name, link, price (SAR, incl. VAT),
 * availability, model and specifications — only stored data, nothing invented.
 */
export function llmsFullTxt(d: { siteUrl: string; storeName: string; categories: { id: string; slug: string; name: string; nameAr: string }[]; products: CatalogueProduct[] }): string {
  const base = d.siteUrl.replace(/\/$/, '');
  const out = [
    `# ${d.storeName} — full product catalogue`,
    '',
    `> Official CELIBERY online store for Saudi Arabia. Prices are in Saudi riyals (SAR) and include VAT. English pages: ${base}/en, Arabic pages: ${base}/ar.`,
    '',
  ];
  for (const c of d.categories) {
    const items = d.products.filter((p) => String(p.category) === c.id && p.dataSource !== 'demo');
    if (!items.length) continue;
    out.push(`## ${c.name}${c.nameAr ? ` (${c.nameAr})` : ''}`, `${base}/en/c/${c.slug}`, '');
    for (const p of items) {
      const en = p.name?.en || p.name?.ar || p.slug;
      out.push(`### ${en}`);
      if (p.name?.ar && p.name.ar !== en) out.push(`- Arabic name: ${p.name.ar}`);
      out.push(`- Link: ${base}/en/p/${p.slug} (Arabic: ${base}/ar/p/${p.slug})`);
      out.push(`- Price: SAR ${(p.price / 100).toFixed(2)} incl. VAT${p.compareAtPrice && p.compareAtPrice > p.price ? ` (was SAR ${(p.compareAtPrice / 100).toFixed(2)})` : ''}`);
      out.push(`- Availability: ${p.stock > 0 ? 'in stock' : 'out of stock'}`);
      out.push(`- SKU: ${p.sku}${p.model ? ` · Model: ${p.model}` : ''}`);
      const a = p.attributes ?? {};
      // Airlines use watt-hours: mAh × 3.7 V (nominal cell voltage) ÷ 1000.
      if (a.capacityMah) out.push(`- Capacity: ${a.capacityMah.toLocaleString('en-US')} mAh (about ${Math.round((a.capacityMah * 3.7) / 1000)} Wh at 3.7 V)`);
      if (a.powerW) out.push(`- Power: ${a.powerW} W`);
      if (a.connectors?.length) out.push(`- Connectors: ${a.connectors.join(', ')}`);
      for (const s of p.specs ?? []) {
        if (!s.label?.en || !s.value?.en) continue;
        // Already listed above from the product record.
        if ((s.label.en === 'Model' && p.model) || (s.label.en === 'Capacity' && a.capacityMah)) continue;
        out.push(`- ${s.label.en}: ${s.value.en}`);
      }
      if (p.shortDescription?.en) out.push('', p.shortDescription.en.replace(/\s+/g, ' ').trim());
      out.push('');
    }
  }
  out.push(`Sitemap: ${base}/sitemap.xml`, '');
  return out.join('\n');
}

export async function llmsFull(_req: Request, res: Response) {
  const [s, cats, products] = await Promise.all([
    getSettings(),
    svc.listCategories(),
    Product.find({ status: 'active' }).select('slug sku model name shortDescription price compareAtPrice stock category specs attributes dataSource').sort({ category: 1, sortOrder: 1, createdAt: 1 }).lean(),
  ]);
  const name = (l?: { en?: string; ar?: string }) => l?.en || l?.ar || '';
  res.type('text/plain').setHeader('Cache-Control', 'public, max-age=300');
  res.send(
    llmsFullTxt({
      siteUrl: env.PUBLIC_SITE_URL,
      storeName: name(s?.business?.name as { en?: string }) || 'CELIBERY International',
      categories: cats.map((c) => ({ id: String(c._id), slug: c.slug, name: name(c.name as { en?: string }), nameAr: (c.name as { ar?: string })?.ar ?? '' })),
      products: products as unknown as CatalogueProduct[],
    }),
  );
}

export async function llms(_req: Request, res: Response) {
  const now = new Date();
  const [s, cats, campaigns, pages, guides, faq] = await Promise.all([
    getSettings(),
    svc.listCategories(),
    Campaign.find({ active: true, $and: [{ $or: [{ startsAt: null }, { startsAt: { $exists: false } }, { startsAt: { $lte: now } }] }, { $or: [{ endsAt: null }, { endsAt: { $exists: false } }, { endsAt: { $gte: now } }] }] })
      .select('slug title')
      .lean(),
    Page.find().select('slug title status').sort({ slug: 1 }).lean(),
    BlogPost.find({ status: 'published', publishedAt: { $ne: null, $lte: now } }).select('slug title excerpt').sort({ publishedAt: -1 }).limit(50).lean(),
    publicFaqPage().catch(() => null),
  ]);
  const en = (l?: { en?: string; ar?: string }) => l?.en || l?.ar || '';
  const c = s?.commerce ?? {};
  const sar = (h: number) => `SAR ${(h / 100).toFixed(2)}`;
  const delivery = c.shippingAvailable === false
    ? 'temporarily paused'
    : c.freeDelivery !== false
      ? 'free delivery across Saudi Arabia'
      : `${sar(c.deliveryFee ?? 0)}${c.freeDeliveryThreshold ? `, free on orders from ${sar(c.freeDeliveryThreshold)}` : ''}`;
  const pm = availablePaymentMethods(s);
  const payments = [pm.card && 'mada / Visa / Mastercard', pm.applepay && 'Apple Pay', pm.stcpay && 'STC Pay', pm.tabby && 'Tabby', pm.cod && 'Cash on delivery'].filter(Boolean) as string[];
  res.type('text/plain').setHeader('Cache-Control', 'public, max-age=300');
  res.send(
    llmsTxt({
      siteUrl: env.PUBLIC_SITE_URL,
      storeName: en(s?.business?.name) || 'CELIBERY International',
      description: en(s?.business?.description),
      categories: cats.map((x) => ({ slug: x.slug, name: en(x.name as { en?: string }), productCount: x.productCount, description: (x as { description?: { en?: string } }).description?.en })),
      campaigns: campaigns.map((x) => ({ slug: x.slug, title: en(x.title as { en?: string }) })),
      pages: pages.map((p) => ({ slug: p.slug, title: en(p.title as { en?: string }) || p.slug, approved: p.status === 'approved' })),
      guides: guides.map((g) => ({ slug: g.slug, title: en(g.title as { en?: string }) || g.slug, excerpt: en(g.excerpt as { en?: string }) })),
      faqs: (faq?.items ?? []).filter((f) => f.question?.en && f.answer?.en).slice(0, 30).map((f) => ({ question: f.question!.en!, answer: f.answer!.en! })),
      delivery: c.warrantyEnabled && c.warrantyMonths ? `${delivery}; ${c.warrantyMonths}-month warranty` : delivery,
      payments,
      contact: { email: s?.business?.email || undefined, phone: s?.business?.phone || undefined, whatsapp: s?.business?.whatsappNumber || undefined },
    }),
  );
}

const xmlEsc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);

/** One sitemap file holds at most 50,000 URLs; each entry here is two (Arabic and English). */
export const SITEMAP_ENTRIES_PER_FILE = 20_000;

/**
 * Every indexable public page, once per language. Mirrors the crawler pages' index rules
 * (modules/seo/prerender.ts): no sample (demo) products, no empty categories or collections, and
 * /collection/bundles is left to /bundles. Private pages (cart, checkout, account…) never appear.
 */
async function sitemapEntries(): Promise<string[]> {
  const now = new Date();
  const [cats, prods, pages, collections, campaigns, posts, filledCats] = await Promise.all([
    Category.find({ active: true }).select('slug updatedAt').lean(),
    Product.find({ status: 'active', dataSource: { $ne: 'demo' } }).select('slug updatedAt images name').lean(),
    Page.find({ status: 'approved' }).select('slug updatedAt').lean(),
    ProductCollection.find({ active: true, slug: { $ne: 'bundles' } }).select('slug updatedAt').lean(),
    Campaign.find({ active: true, $and: [{ $or: [{ startsAt: null }, { startsAt: { $exists: false } }, { startsAt: { $lte: now } }] }, { $or: [{ endsAt: null }, { endsAt: { $exists: false } }, { endsAt: { $gte: now } }] }] })
      .select('slug updatedAt')
      .lean(),
    BlogPost.find({ status: 'published', publishedAt: { $ne: null, $lte: now } }).select('slug updatedAt').lean(),
    Product.distinct('category', { status: 'active' }),
  ]);
  const withProducts = new Set(filledCats.map(String));
  // A collection's product list can be automatic (best sellers…): count it the way its page does.
  const liveCollections = (
    await Promise.all(collections.map(async (c) => ((await svc.collectionWithProducts(c.slug).catch(() => null))?.products?.length ? c : null)))
  ).filter((c): c is (typeof collections)[number] => Boolean(c));
  const hasBundles =
    Boolean(await Product.exists({ status: 'active', isBundle: true })) || Boolean((await svc.collectionWithProducts('bundles').catch(() => null))?.products?.length);
  const base = env.PUBLIC_SITE_URL.replace(/\/$/, '');
  const abs = (u: string) => (/^https?:\/\//i.test(u) ? u : `${base}${u.startsWith('/') ? '' : '/'}${u}`);
  type U = { path: string; lastmod?: Date; images?: string[] };
  const urls: U[] = [
    { path: '' },
    { path: '/shop' },
    ...(hasBundles ? [{ path: '/bundles' }] : []),
    { path: '/about' },
    { path: '/contact' },
    { path: '/support' },
    ...cats.filter((c) => withProducts.has(String(c._id))).map((c) => ({ path: `/c/${c.slug}`, lastmod: c.updatedAt as Date })),
    // Product photos are listed for image search (up to 10 per product).
    ...prods.map((p) => ({
      path: `/p/${p.slug}`,
      lastmod: p.updatedAt as Date,
      images: ((p.images ?? []) as { url?: string }[])
        .filter((i) => i.url && !/\.svg($|\?)/i.test(i.url))
        .slice(0, 10)
        .map((i) => abs(i.url!)),
    })),
    ...liveCollections.map((c) => ({ path: `/collection/${c.slug}`, lastmod: c.updatedAt as Date })),
    ...campaigns.map((c) => ({ path: `/campaign/${c.slug}`, lastmod: c.updatedAt as Date })),
    ...pages.map((p) => ({ path: `/page/${p.slug}`, lastmod: p.updatedAt as Date })),
    ...(posts.length ? [{ path: '/blog', lastmod: posts.reduce((m, p) => (p.updatedAt && (p.updatedAt as Date) > m ? (p.updatedAt as Date) : m), new Date(0)) }] : []),
    ...posts.map((p) => ({ path: `/blog/${p.slug}`, lastmod: p.updatedAt as Date })),
  ];
  // The FAQ page is listed only once something is published on it.
  const faqChanged = await lastPublishedChange();
  if (faqChanged) urls.push({ path: '/faq', lastmod: faqChanged });
  const seen = new Set<string>();
  return urls
    .filter((u) => (seen.has(u.path) ? false : (seen.add(u.path), true)))
    .map((u) => {
      const ar = xmlEsc(`${base}/ar${u.path}`);
      const en = xmlEsc(`${base}/en${u.path}`);
      const alt = `<xhtml:link rel="alternate" hreflang="ar-SA" href="${ar}"/><xhtml:link rel="alternate" hreflang="en-SA" href="${en}"/><xhtml:link rel="alternate" hreflang="x-default" href="${ar}"/>`;
      const valid = u.lastmod && !Number.isNaN(new Date(u.lastmod).getTime());
      const lm = valid ? `<lastmod>${new Date(u.lastmod!).toISOString()}</lastmod>` : '';
      const img = (u.images ?? []).map((i) => `<image:image><image:loc>${xmlEsc(i)}</image:loc></image:image>`).join('');
      return `<url><loc>${ar}</loc>${lm}${alt}${img}</url>\n<url><loc>${en}</loc>${lm}${alt}${img}</url>`;
    });
}

/** The sitemap's addresses with their dates (IndexNow, modules/seo/indexnow.ts). */
export async function indexableUrls(): Promise<{ loc: string; lastmod?: Date }[]> {
  return (await sitemapEntries()).flatMap((entry) =>
    [...entry.matchAll(/<loc>([^<]+)<\/loc>(?:<lastmod>([^<]+)<\/lastmod>)?<xhtml/g)].map((m) => ({ loc: m[1].replace(/&amp;/g, '&'), lastmod: m[2] ? new Date(m[2]) : undefined })),
  );
}

const URLSET_OPEN = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n';

/** /sitemap.xml: the URL set, or a sitemap index once the catalogue outgrows one file. */
export async function sitemap(_req: Request, res: Response) {
  const entries = await sitemapEntries();
  res.type('application/xml').setHeader('Cache-Control', 'public, max-age=300');
  if (entries.length <= SITEMAP_ENTRIES_PER_FILE) return res.send(`${URLSET_OPEN}${entries.join('\n')}\n</urlset>`);
  const base = env.PUBLIC_SITE_URL.replace(/\/$/, '');
  const files = Math.ceil(entries.length / SITEMAP_ENTRIES_PER_FILE);
  const list = Array.from({ length: files }, (_, i) => `<sitemap><loc>${xmlEsc(`${base}/sitemap-${i + 1}.xml`)}</loc></sitemap>`).join('\n');
  return res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${list}\n</sitemapindex>`);
}

/** /sitemap-N.xml: one part of a large sitemap (listed by the index above). */
export async function sitemapPart(req: Request, res: Response) {
  const n = Number(req.params.n);
  const entries = await sitemapEntries();
  const part = entries.slice((n - 1) * SITEMAP_ENTRIES_PER_FILE, n * SITEMAP_ENTRIES_PER_FILE);
  // Parts exist only while /sitemap.xml is an index (a small catalogue is served whole there).
  if (!Number.isInteger(n) || n < 1 || !part.length || entries.length <= SITEMAP_ENTRIES_PER_FILE) return res.status(404).type('text/plain').send('Not found');
  res.type('application/xml').setHeader('Cache-Control', 'public, max-age=300');
  return res.send(`${URLSET_OPEN}${part.join('\n')}\n</urlset>`);
}
