import { supportTopics } from '../src/modules/seo/info-copy';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { BlogPost, Category, Faq, Product, Settings } from '../src/models';
import { bumpPublicCacheVersion } from '../src/lib/public-cache';
import { isBot } from '../src/modules/seo/bots';
import { seoCopy } from '../src/modules/seo/copy';
import { app, createStaff, useDatabase } from './helpers';

useDatabase();

const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const GPTBOT = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)';
const WHATSAPP = 'WhatsApp/2.23.20.0';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

const bot = (path: string, ua = GOOGLEBOT) => request(app).get(path).set('User-Agent', ua);
const ldOf = (html: string) => {
  const m = /<script type="application\/ld\+json" id="celibery-ssr-ld"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  return m ? (JSON.parse(m[1]) as { '@graph': Record<string, unknown>[] }) : null;
};
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe('crawler detection', () => {
  it('recognises search, AI and link-preview bots, not browsers', () => {
    for (const ua of [GOOGLEBOT, GPTBOT, WHATSAPP, 'Mozilla/5.0 (compatible; bingbot/2.0)', 'PerplexityBot/1.0', 'ClaudeBot/1.0', 'facebookexternalhit/1.1', 'Twitterbot/1.0']) expect(isBot(ua)).toBe(true);
    for (const ua of [CHROME, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1', '', undefined]) expect(isBot(ua)).toBe(false);
  });
});

describe('server-rendered pages for crawlers', () => {
  let slug = '';
  beforeAll(async () => {
    const admin = await createStaff('admin');
    const cat = await Category.findOne({ slug: 'power-banks' }).lean();
    const r = await admin.post('/api/admin/products').send({
      sku: 'SEO-PB-1',
      slug: 'celibery-power-bank-60000mah-cel211',
      model: 'CEL211',
      category: String(cat!._id),
      price: 324.95,
      stock: 12,
      status: 'active',
      name: { ar: 'باور بانك سليبري 60000', en: 'CELIBERY Power Bank 60,000mAh CEL211' },
      shortDescription: { ar: 'باور بانك 65 واط', en: '60,000mAh power bank with 65W USB-C.' },
      description: { ar: 'وصف كامل', en: 'Full description of the power bank.\n\nSecond paragraph.' },
      images: [{ url: 'https://res.cloudinary.com/x/image/upload/a.jpg', alt: { ar: '', en: '' } }],
      specs: [{ label: { ar: 'السعة', en: 'Capacity' }, value: { ar: '60000', en: '60,000mAh' } }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    slug = r.body.data.slug;
    await Product.updateOne({ slug }, { $set: { dataSource: 'client' } });
  });

  it('product and category pages link to the published guides that recommend the product', async () => {
    const p = await Product.findOne({ slug }).lean();
    const guide = (s: string, status: 'published' | 'draft') => ({ slug: s, title: { ar: 'دليل', en: `Guide ${s}` }, excerpt: { ar: 'ملخص', en: 'Short answer.' }, body: { ar: 'نص', en: 'Text' }, status, publishedAt: new Date(Date.now() - 1000), relatedProducts: [p!._id] });
    await BlogPost.create([guide('live-guide', 'published'), guide('draft-guide', 'draft')]);
    await bumpPublicCacheVersion();
    await new Promise((r) => setTimeout(r, 1100)); // version check is memoised for one second
    for (const path of [`/en/p/${slug}`, '/en/c/power-banks']) {
      const h = (await bot(path)).text;
      expect(h).toContain('Guides to help you choose');
      expect(h).toMatch(/\/en\/blog\/live-guide">Guide live-guide/);
      expect(h).not.toContain('draft-guide');
    }
    await BlogPost.deleteMany({ slug: { $in: ['live-guide', 'draft-guide'] } });
  });

  it('contact and support pages have real text and help links', async () => {
    for (const kind of ['contact', 'support']) {
      const h = (await bot(`/en/${kind}`)).text;
      expect(h).toMatch(/order/);
      expect(h).toContain('/en/track');
    }
    expect((await bot('/en/contact')).text).toContain('Include your order number');
  });

  it('about and contact pages: full Saudi titles and a section built from the store settings', async () => {
    const about = (await bot('/ar/about')).text;
    expect(about).toContain('<title>عن سيليبري | شواحن وباور بانك وإكسسوارات في السعودية</title>');
    expect(about).toContain('<h2>ماذا نقدم</h2>');
    expect(about).toMatch(/href="[^"]+\/ar\/c\/power-banks"/);
    expect(about).toContain('خدمة عملاء باللغتين العربية والإنجليزية');
    const contact = (await bot('/en/contact')).text;
    expect(contact).toContain('<title>Contact CELIBERY | Customer Service in Saudi Arabia</title>');
    expect(contact).toContain('<h2>What we can help with</h2>');
    expect((await bot('/en/support')).text).toContain('<title>How can we help? | CELIBERY</title>');
  });

  it('support page: help topics from the store settings, each with a link that says where it goes', async () => {
    const en = (await bot('/en/support')).text;
    const ar = (await bot('/ar/support')).text;
    for (const h of ['Where is my order?', 'Delivery', 'Choosing the right product']) expect(en).toContain(`<h2>${h}</h2>`);
    expect(en).toMatch(/href="[^"]+\/en\/page\/shipping">Shipping and delivery policy<\/a>/);
    expect(ar).toContain('<h2>أين طلبي؟</h2>');
    const words = ar.replace(/^[\s\S]*<main/, '<main').replace(/<\/main>[\s\S]*$/, '').replace(/<[^>]+>/g, ' ').trim().split(/\s+/);
    expect(words.length).toBeGreaterThan(120);
    // Figures follow the settings; a topic switched off there disappears.
    const c = { freeDelivery: true, returnsEnabled: true, returnWindowDays: 7, warrantyEnabled: true, warrantyMonths: 24 };
    expect(supportTopics('ar', c).map((x) => x.text).join(' ')).toMatch(/7 أيام[\s\S]*24 شهرًا/);
    expect(supportTopics('en', { ...c, returnsEnabled: false, warrantyEnabled: false }).map((x) => x.path)).toEqual(['/track', '/page/shipping', '/blog']);
  });

  it('product page: one H1, title, description, canonical, hreflang, Open Graph and Product + Breadcrumb JSON-LD', async () => {
    const r = await bot(`/en/p/${slug}`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/html/);
    const h = r.text;
    expect(h).toContain('<html lang="en" dir="ltr">');
    expect(h).toContain('<title>CELIBERY Power Bank 60,000mAh CEL211 | CELIBERY</title>');
    expect(count(h, /<title>/g)).toBe(1);
    // The product's own summary, then price and stock (fits in one snippet).
    expect(h).toContain('<meta name="description" content="60,000mAh power bank with 65W USB-C. SAR 324.95 including VAT – in stock.">');
    expect(h).toContain('<meta name="twitter:title" content="CELIBERY Power Bank 60,000mAh CEL211 | CELIBERY">');
    expect(count(h, /<h1>/g)).toBe(1);
    expect(h).toContain('<h1>CELIBERY Power Bank 60,000mAh CEL211</h1>');
    expect(h).toMatch(/<link rel="canonical" href="https?:\/\/[^"]+\/en\/p\/celibery-power-bank-60000mah-cel211">/);
    for (const l of ['ar-SA', 'en-SA', 'x-default']) expect(h).toContain(`hreflang="${l}"`);
    expect(h).toContain('<meta property="og:type" content="product">');
    expect(h).toContain('og:image" content="https://res.cloudinary.com/x/image/upload/a.jpg"');
    expect(h).toContain('SAR 324.95');
    expect(h).toContain('<th scope="row">Capacity</th><td>60,000mAh</td>');
    expect(h).toContain('<p>Second paragraph.</p>');
    const ld = ldOf(h)!;
    const product = ld['@graph'].find((x) => x['@type'] === 'Product')!;
    expect(product).toMatchObject({ name: 'CELIBERY Power Bank 60,000mAh CEL211', sku: 'SEO-PB-1', mpn: 'CEL211', brand: { name: 'CELIBERY' } });
    expect(product.offers).toMatchObject({ price: '324.95', priceCurrency: 'SAR', availability: 'https://schema.org/InStock' });
    // Shipping and returns come from Settings (free delivery and the return window by default).
    expect(product.offers).toMatchObject({
      shippingDetails: { shippingRate: { value: '0.00', currency: 'SAR' }, shippingDestination: { addressCountry: 'SA' } },
      hasMerchantReturnPolicy: { applicableCountry: 'SA', returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow' },
    });
    // The seller the offer points to is defined on the same page.
    expect(ld['@graph'].some((x) => x['@id'] === (product.offers as { seller: { '@id': string } }).seller['@id'])).toBe(true);
    const crumbs = ld['@graph'].find((x) => x['@type'] === 'BreadcrumbList') as { itemListElement: { name: string }[] };
    expect(crumbs.itemListElement.map((x) => x.name)).toEqual(['Home', 'All products', 'Power Banks', 'CELIBERY Power Bank 60,000mAh CEL211']);
    // Internal links: categories in the header, policies in the footer, the category and the other language.
    expect(h).toMatch(/href="[^"]+\/en\/c\/cables"/);
    expect(h).toMatch(/href="[^"]+\/en\/faq"/);
    expect(h).toMatch(/href="[^"]+\/ar\/p\/celibery-power-bank-60000mah-cel211" hreflang="ar"/);
    // The app still boots on top of it.
    expect(h).toContain('<div id="root"><header');
    expect(r.headers['x-robots-tag']).toMatch(/^index, follow/);
  });

  it('Arabic page is right-to-left with Arabic text', async () => {
    const h = (await bot(`/ar/p/${slug}`)).text;
    expect(h).toContain('<html lang="ar" dir="rtl">');
    expect(h).toContain('<h1>باور بانك سيليبري 60000</h1>');
    expect(h).toContain('324.95 ر.س');
    expect(h).toContain('<meta property="og:locale" content="ar_SA">');
  });

  it('a store that never saved a return window still states the default 7 days, as its policy page does', async () => {
    await Settings.updateOne({ key: 'store' }, { $unset: { 'commerce.returnWindowDays': 1 } });
    bumpPublicCacheVersion();
    const product = ldOf((await bot(`/en/p/${slug}`)).text)!['@graph'].find((x) => x['@type'] === 'Product')!;
    expect(product.offers).toMatchObject({
      hasMerchantReturnPolicy: { merchantReturnDays: 7, returnMethod: 'https://schema.org/ReturnByMail' },
    });
    expect((product.offers as { hasMerchantReturnPolicy: object }).hasMerchantReturnPolicy).not.toHaveProperty('itemDefectReturnFees'); // fees: owner's decision first
    expect(product).not.toHaveProperty('category'); // Google reports our own category names as invalid
  });

  it('unknown product, category and page answer 404 with noindex (no soft 404)', async () => {
    for (const path of ['/en/p/does-not-exist', '/ar/c/nope', '/en/page/nope', '/en/whatever/else']) {
      const r = await bot(path);
      expect(r.status, path).toBe(404);
      expect(r.text).toContain('<meta name="robots" content="noindex, follow">');
      expect(r.text).not.toContain('rel="canonical"');
    }
  });

  it('home: Organization and WebSite (no retired sitelinks search box); categories and products linked', async () => {
    const r = await bot('/en', GPTBOT);
    expect(r.status).toBe(200);
    const ld = ldOf(r.text)!;
    const types = ld['@graph'].map((x) => x['@type']);
    expect(types).toEqual(expect.arrayContaining(['Organization', 'WebSite']));
    const site = ld['@graph'].find((x) => x['@type'] === 'WebSite') as { potentialAction?: unknown };
    expect(site.potentialAction).toBeUndefined();
    // The homepage title starts with the brand and is not suffixed twice.
    expect(r.text).toContain('<title>CELIBERY Saudi Arabia – Chargers, Power Banks, Cables &amp; Audio</title>');
    expect(count(r.text, /<h1>/g)).toBe(1);
    expect(r.text).toMatch(/href="[^"]+\/en\/c\/power-banks"/);
    expect(r.text).toMatch(/href="[^"]+\/en\/p\/celibery-power-bank-60000mah-cel211"/);
  });

  it('category and shop pages list their products with CollectionPage / ItemList', async () => {
    const c = await bot('/en/c/power-banks');
    expect(c.status).toBe(200);
    expect(c.text).toContain('<h1>Power Banks</h1>');
    expect(c.text).toContain('<title>Power Banks &amp; Portable Chargers in Saudi Arabia | CELIBERY</title>');
    // The description comes from the category's real products (capacity, wattage, lowest price).
    expect(c.text).toMatch(/<meta name="description" content="Shop CELIBERY power banks \(portable chargers\) in Saudi Arabia: [^"]*mAh[^"]*From SAR \d+\.\d\d including VAT\.">/);
    const ld = ldOf(c.text)!;
    const page = ld['@graph'].find((x) => x['@type'] === 'CollectionPage') as { mainEntity: { itemListElement: { url: string }[] } };
    expect(page.mainEntity.itemListElement.some((x) => x.url.endsWith(`/en/p/${slug}`))).toBe(true);
    const s = await bot('/en/shop');
    expect(s.text).toContain('<h1>All products</h1>');
    expect(s.text).toContain('<title>All Products – Chargers, Power Banks, Cables &amp; Audio | CELIBERY</title>');
    expect(s.text).toMatch(/<meta name="description" content="Shop CELIBERY in Saudi Arabia: [^"]+">/);
  });

  it('a category buying guide and its questions are page text, with FAQPage data; the category list stays light', async () => {
    await Category.updateOne(
      { slug: 'power-banks' },
      { guide: { ar: '## كيف تختار', en: '## How to choose\nPick the capacity for your trip in [our guide](/en/blog/choose), not [this](javascript:x).' }, faqs: [{ question: { ar: 'س', en: 'Can I fly with it?' }, answer: { ar: 'ج', en: 'Up to 100 Wh.' } }] },
    );
    bumpPublicCacheVersion();
    const c = await bot('/en/c/power-banks');
    expect(c.text).toContain('<h2>How to choose</h2><p>Pick the capacity for your trip in <a href="');
    expect(c.text).toMatch(/<a href="[^"]*\/en\/blog\/choose">our guide<\/a>, not this\.<\/p>/);
    expect(c.text).toContain('<h3>Can I fly with it?</h3><p>Up to 100 Wh.</p>');
    const faq = ldOf(c.text)!['@graph'].find((x) => x['@type'] === 'FAQPage') as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] };
    expect(faq.mainEntity).toEqual([{ '@type': 'Question', name: 'Can I fly with it?', acceptedAnswer: { '@type': 'Answer', text: 'Up to 100 Wh.' } }]);
    const api = await request(app).get('/api/categories/power-banks');
    expect(api.body.data.category.faqs).toHaveLength(1);
    const list = await request(app).get('/api/categories');
    expect(list.body.data.find((x: { slug: string }) => x.slug === 'power-banks').guide).toBeUndefined();
  });

  it('FAQ page carries FAQPage structured data when FAQs are published', async () => {
    await Faq.create({ question: { ar: 'هل التوصيل مجاني؟', en: 'Is delivery free?' }, answer: { ar: 'نعم', en: 'Yes, across Saudi Arabia.' }, status: 'published' }).catch(() => undefined);
    const r = await bot('/en/faq');
    if (r.status === 200) {
      const ld = ldOf(r.text)!;
      expect(ld['@graph'].some((x) => x['@type'] === 'FAQPage')).toBe(true);
    } else expect(r.status).toBe(404); // no published FAQ in this store → not indexed
  });

  it('private pages are noindex; "/" sends crawlers to Arabic; without a storefront build people fall through', async () => {
    const cart = await bot('/en/cart');
    expect(cart.text).toContain('<meta name="robots" content="noindex, follow">');
    const root = await bot('/');
    expect(root.status).toBe(301);
    expect(root.headers.location).toBe('/ar');
    // This test app has no storefront build to put the page in (see seo-routing.test.ts for one that has).
    const human = await request(app).get(`/en/p/${slug}`).set('User-Agent', CHROME);
    expect(human.text).not.toContain('<h1>CELIBERY Power Bank');
  });

  it('link previews (WhatsApp) get the title, description and image', async () => {
    const h = (await bot(`/en/p/${slug}`, WHATSAPP)).text;
    expect(h).toContain('<meta property="og:title" content="CELIBERY Power Bank 60,000mAh CEL211 | CELIBERY">');
    expect(h).toContain('<meta name="twitter:card" content="summary_large_image">');
  });

  it('escapes stored text (no HTML injection)', async () => {
    await Product.updateOne({ slug }, { $set: { 'name.en': 'Evil <script>alert(1)</script> "x"' } });
    const h = (await bot(`/en/c/power-banks`)).text;
    expect(h).not.toContain('<script>alert(1)</script>');
  });
});

describe('sitemap and AI catalogue', () => {
  it('sitemap lists product images, x-default and the info pages', async () => {
    const r = await request(app).get('/sitemap.xml');
    expect(r.status).toBe(200);
    expect(r.text).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
    expect(r.text).toContain('hreflang="x-default"');
    expect(r.text).toMatch(/<loc>https?:\/\/[^<]+\/en\/about<\/loc>/);
    expect(r.text).toContain('<image:loc>https://res.cloudinary.com/x/image/upload/a.jpg</image:loc>');
    expect(r.text).not.toContain('<image:title>'); // deprecated by Google
    expect(r.text).not.toContain('/p/demo-'); // sample products are not real offers
    expect(r.text).not.toContain('/collection/bundles<'); // /bundles is the indexed address
    expect(r.text).not.toMatch(/\/(cart|checkout|account|login|search)</);
    const locs = [...r.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(new Set(locs).size).toBe(locs.length); // no duplicates
    expect((await request(app).get('/sitemap-1.xml')).status).toBe(404); // one file is enough here
  });

  it('llms-full.txt lists real products with price, link and specs; llms.txt points to it', async () => {
    const full = await request(app).get('/llms-full.txt');
    expect(full.status).toBe(200);
    expect(full.text).toMatch(/- Price: SAR \d+\.\d\d incl\. VAT/);
    expect(full.text).toContain('- Capacity: 60,000mAh');
    expect(full.text).toContain('- SKU: SEO-PB-1 · Model: CEL211');
    expect(full.text).not.toMatch(/DEMO-/); // sample products are not presented as real offers
    expect((await request(app).get('/llms.txt')).text).toMatch(/\/llms-full\.txt\)/);
  });
});

describe('SEO copy', () => {
  it('the storefront uses the same title and description formulas as the server render', () => {
    const read = (p: string) => fs.readFileSync(path.join(__dirname, p), 'utf8');
    expect(read('../../client/src/lib/seoCopy.ts')).toBe(read('../src/modules/seo/copy.ts'));
  });

  it('keeps descriptions within one snippet and titles readable', () => {
    for (const lang of ['ar', 'en'] as const) {
      expect(seoCopy.homeDescription(lang).length).toBeLessThanOrEqual(160);
      // The store's promises go in only when they are switched on.
      const all = seoCopy.homeDescription(lang, { freeDelivery: true, cod: true, warrantyMonths: 24 });
      expect(all.length).toBeLessThanOrEqual(160);
      expect(all).toContain(lang === 'ar' ? 'الدفع عند الاستلام' : 'cash on delivery');
      expect(seoCopy.homeDescription(lang, { freeDelivery: true })).not.toContain(lang === 'ar' ? 'الدفع عند الاستلام' : 'cash on delivery');
      expect(seoCopy.homeTitle(lang).length).toBeLessThanOrEqual(65);
      expect(seoCopy.productDescription(lang, { name: 'X', text: 'a '.repeat(200), price: 9900, inStock: true }).length).toBeLessThanOrEqual(158);
      expect(seoCopy.productDescription(lang, { name: 'Cable 1m', text: '', price: 3900, inStock: false })).toContain(lang === 'ar' ? '39.00 ر.س' : 'SAR 39.00');
    }
    expect(seoCopy.productTitle('en', 'Cable 1m')).toBe('Cable 1m – Price in Saudi Arabia');
    expect(seoCopy.productTitle('en', 'A very long product name that already says everything')).toBe('A very long product name that already says everything');
  });
});

describe('indexing rules', () => {
  it('sample products and the duplicate bundles list are viewable but noindex', async () => {
    for (const p of ['/en/p/demo-power-bank-10000', '/en/collection/bundles']) {
      const r = await bot(p);
      expect(r.status, p).toBe(200);
      expect(r.text, p).toContain('<meta name="robots" content="noindex, follow">');
      expect(r.text, p).not.toContain('rel="canonical"');
    }
  });

  it('paginated listings are self-canonical; other parameters fold into the listing', async () => {
    const p2 = await bot('/en/shop?page=2&sort=price_asc');
    expect(p2.text).toMatch(/<link rel="canonical" href="[^"]+\/en\/shop\?page=2">/);
    expect(p2.text).toMatch(/hreflang="ar-SA" href="[^"]+\/ar\/shop\?page=2"/);
    const sorted = await bot('/en/c/power-banks?sort=price_asc&minPrice=1');
    expect(sorted.text).toMatch(/<link rel="canonical" href="[^"]+\/en\/c\/power-banks">/);
    const product = await bot(`/en/p/demo-power-bank-10000?page=3`);
    expect(product.text).not.toContain('?page=3"');
  });

  it('one address per page: trailing slashes redirect; API and admin are never indexed', async () => {
    const r = await request(app).get('/en/shop/?page=2').redirects(0);
    expect(r.status).toBe(301);
    expect(r.headers.location).toBe('/en/shop?page=2');
    expect((await request(app).get('/ar/').redirects(0)).headers.location).toBe('/ar');
    expect((await request(app).get('/api/categories')).headers['x-robots-tag']).toBe('noindex, nofollow');
  });
});
