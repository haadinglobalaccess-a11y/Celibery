import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Category, Order, Page, Product, Settings } from '../src/models';
import { createApp } from '../src/app';
import { buildCsp } from '../src/lib/csp';
import { cleanLineText } from '../src/lib/text';
import { validGtin } from '../src/modules/admin/admin.schemas';
import { arrivalDate, deliveryRange, flightRule, productFaq } from '../src/modules/seo/productFaq';
import { isProfileUrl } from '../src/modules/seo/prerender';
import { __setConversionsFetchForTests, purchaseRequests } from '../src/modules/tracking/conversions';
import { address, app, client, contact, createStaff, uid, useDatabase } from './helpers';

/** Website audit of 25 Dec 2026: measurement, delivery date, barcode, product questions, comparison, reviews. */
useDatabase();
const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const page = async (p: string) => (await request(app).get(p).set('User-Agent', GOOGLEBOT)).text;
const graph = (html: string) => (JSON.parse(/id="celibery-ssr-ld"[^>]*>([\s\S]*?)<\/script>/.exec(html)![1]) as { '@graph': Record<string, unknown>[] })['@graph'];

let admin: Awaited<ReturnType<typeof createStaff>>;
let productId = '';
beforeAll(async () => {
  admin = await createStaff('admin');
  const cat = await Category.findOne({ slug: 'power-banks' }).lean();
  const make = async (sku: string, mah: number, extra: Record<string, unknown> = {}) => {
    const r = await admin.post('/api/admin/products').send({
      sku, slug: sku.toLowerCase(), model: sku, category: String(cat!._id), price: 149, stock: 50, status: 'active',
      name: { ar: `باور بانك \u0633\u0644\u064a\u0628\u0631\u064a ${mah}`, en: `CELIBERY Power Bank ${mah}` },
      images: [{ url: 'https://res.cloudinary.com/x/image/upload/a.jpg' }],
      attributes: { capacityMah: mah, powerW: 22.5, connectors: ['usb-c', 'usb-a'] },
      ...extra,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return String(r.body.data._id);
  };
  productId = await make('AUD-20', 20000, { gtin: '4006381333931' });
  await make('AUD-50', 50000, { specs: [{ label: { ar: 'الوزن', en: 'Weight' }, value: { ar: '900 جم', en: '900 g' } }] });
});

describe('delivery date', () => {
  it('counts working days on the Saudi calendar, without Fridays', () => {
    expect(arrivalDate(3, new Date('2026-12-23T10:00:00Z')).toISOString().slice(0, 10)).toBe('2026-12-27'); // Wed → Thu, Sat, Sun
    expect(arrivalDate(1, new Date('2026-12-23T22:00:00Z')).toISOString().slice(0, 10)).toBe('2026-12-26'); // already Thursday in Riyadh
    expect(deliveryRange({ deliveryDaysMin: 2, deliveryDaysMax: 3 }, 'en')).toBe('2–3 working days');
    expect(deliveryRange({ deliveryDaysMin: null, deliveryDaysMax: null }, 'en')).toBe('');
  });

  it('is on the product page and in its offer once the store sets it', async () => {
    expect(await page('/en/p/aud-20')).not.toContain('working days');
    expect((await admin.put('/api/admin/settings').send({ commerce: { deliveryDaysMin: 2, deliveryDaysMax: 3 } })).status).toBe(200);
    const html = await page('/en/p/aud-20');
    expect(html).toContain('2–3 working days');
    const product = graph(html).find((n) => n['@type'] === 'Product') as { offers: { shippingDetails: { deliveryTime: { transitTime: unknown } } }; gtin: string };
    expect(product.offers.shippingDetails.deliveryTime.transitTime).toMatchObject({ minValue: 2, maxValue: 3, unitCode: 'DAY' });
    expect(product.gtin).toBe('4006381333931');
  });
});

describe('product questions and comparison', () => {
  it('flight answers follow the watt-hour limits', () => {
    expect([20000, 27000, 30000, 50000].map(flightRule)).toEqual(['cabin', 'cabin', 'approval', 'no']);
  });

  it('claims nothing the store data does not say', () => {
    expect(productFaq({ name: { en: 'X' } }, null, 'en')).toEqual([]);
    const qa = productFaq({ name: { en: 'X' } }, { payments: { card: true, applepay: true, cod: true, sandbox: true } }, 'en');
    expect(qa.map((x) => x.a).join()).toBe('You can pay with: cash on delivery. Prices are in Saudi riyals.');
    const cable = productFaq({ name: { en: 'Cable' }, category: { slug: 'cables' }, attributes: { connectors: ['usb-c', 'lightning'] } }, null, 'en');
    expect(cable[0].a).toMatch(/^It has a Lightning connector/);
  });

  it('are in the page and in FAQPage data; the category compares its products', async () => {
    const html = await page('/en/p/aud-50');
    expect(html).toContain('above the 160 Wh limit');
    const faq = graph(html).find((n) => n['@type'] === 'FAQPage') as { mainEntity: { name: string }[] };
    expect(faq.mainEntity[0].name).toContain('on a plane');
    const cat = await page('/en/c/power-banks');
    expect(cat).toContain('Compare the products');
    expect(cat).toContain('900 g');
    expect(cat).toContain('Not allowed');
    const api = (await request(app).get('/api/categories/power-banks')).body.data;
    expect(api.compare.length).toBeGreaterThan(1);
  });

  it('client and server use the same file', () => {
    const read = (p: string) => fs.readFileSync(path.resolve(__dirname, '../..', p), 'utf8');
    expect(read('client/src/lib/productFaq.ts')).toBe(read('server/src/modules/seo/productFaq.ts'));
  });
});

describe('one brand spelling, real profiles, valid barcodes', () => {
  it('the second Arabic spelling never reaches a page, and searching either finds the product', async () => {
    expect(cleanLineText('\u0633\u0644\u064a\u0628\u0631\u064a')).toBe('سيليبري');
    expect(await page('/ar/p/aud-20')).not.toContain('\u0633\u0644\u064a\u0628\u0631\u064a');
    for (const q of ['\u0633\u0644\u064a\u0628\u0631\u064a', 'سيليبري']) {
      const r = await request(app).get(`/api/products?q=${encodeURIComponent(q)}`);
      expect(r.body.data.length).toBeGreaterThan(0);
    }
  });

  it('leaves short and share links out of sameAs', () => {
    expect(['https://www.tiktok.com/@celibery', 'https://www.linkedin.com/company/x', 'https://x.com/celibery'].every(isProfileUrl)).toBe(true);
    expect(['https://vm.tiktok.com/abc', 'https://www.facebook.com/share/abc', 'https://t.co/x', '', null].some(isProfileUrl)).toBe(false);
  });

  it('checks the barcode digit and sends it to Merchant Center', async () => {
    expect(validGtin('4006381333931')).toBe(true);
    expect(validGtin('4006381333932')).toBe(false);
    expect((await admin.put(`/api/admin/products/${productId}`).send({ gtin: '123' })).status).toBe(400);
    expect((await request(app).get('/merchant-feed-en.xml')).text).toContain('<g:gtin>4006381333931</g:gtin>');
  });
});

describe('measurement', () => {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  beforeAll(async () => {
    __setConversionsFetchForTests(async (url, init) => {
      sent.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
      return { ok: true, status: 200, json: async () => ({ code: 0 }) };
    });
    await Settings.updateOne({ key: 'store' }, { $set: { 'commerce.codEnabled': true } });
  });
  afterAll(() => __setConversionsFetchForTests(null));

  const order = {
    orderNumber: 'C-1', contact: { name: 'A', email: ' Guest@Test.local ', phone: '0551234567' }, total: 14900, currency: 'SAR', lang: 'ar',
    items: [{ sku: 'AUD-20', quantity: 1, unitPrice: 14900 }], marketing: { ip: '1.2.3.4', fbp: 'fb.1' },
  } as unknown as Parameters<typeof purchaseRequests>[0];

  it('builds one hashed purchase per configured platform, with the order number as event id', () => {
    const ids = { metaPixelId: '1', tiktokPixelId: 'T', snapPixelId: 'S' };
    const all = purchaseRequests(order, ids, { meta: { accessToken: 'm' }, tiktok: { accessToken: 't' }, snap: { accessToken: 's' } });
    expect(all.map((r) => r.platform)).toEqual(['meta', 'tiktok', 'snap']);
    for (const r of all) {
      const text = JSON.stringify(r.body);
      expect(text).toContain('"event_id":"C-1"');
      expect(text.toLowerCase()).not.toContain('guest@test.local');
      expect(text).not.toContain('551234567');
    }
    expect(purchaseRequests(order, ids, { meta: null, tiktok: null, snap: null })).toEqual([]);
    expect(purchaseRequests(order, {}, { meta: { accessToken: 'm' }, tiktok: null, snap: null })).toEqual([]);
  });

  it('settings: bad IDs are refused, good ones are public, the token never is', async () => {
    expect((await admin.put('/api/admin/settings').send({ tracking: { ga4Id: '"><script>' } })).status).toBe(400);
    const r = await admin.put('/api/admin/settings').send({ tracking: { ga4Id: 'G-ABC1234567', metaPixelId: '123456789012345', tiktokPixelId: '', snapPixelId: '', askConsent: true, bingVerification: 'ABCDEF0123456789ABCDEF0123456789' } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const pub = (await request(app).get('/api/settings/public')).body.data;
    expect(pub.tracking).toEqual({ ga4Id: 'G-ABC1234567', metaPixelId: '123456789012345', tiktokPixelId: '', snapPixelId: '', askConsent: true });
    expect(await page('/en')).toContain('name="msvalidate.01" content="ABCDEF0123456789ABCDEF0123456789"');
  });

  it('keeps browser details only with consent, and only until the sale is reported', async () => {
    const buy = (tracking?: Record<string, unknown>) =>
      client().post('/api/checkout').send({ idempotencyKey: uid(), items: [{ productId, quantity: 1 }], contact, shippingAddress: address, paymentMethod: 'cod', ...(tracking ? { tracking } : {}) });
    const without = await buy();
    expect(without.status, JSON.stringify(without.body)).toBe(201);
    expect((await Order.findOne({ orderNumber: without.body.data.order.orderNumber }).lean())!.marketing).toBeUndefined();

    const withConsent = await buy({ consent: true, fbp: 'fb.1.123.456' });
    expect(withConsent.status, JSON.stringify(withConsent.body)).toBe(201);
    const n = withConsent.body.data.order.orderNumber as string;
    await expect
      .poll(async () => (await Order.findOne({ orderNumber: n }).lean())!.marketing as Record<string, unknown> | undefined)
      .toMatchObject({ consent: true, sentAt: expect.any(Date) as Date });
    await expect.poll(async () => ((await Order.findOne({ orderNumber: n }).lean())!.marketing as Record<string, unknown>).fbp).toBeUndefined();
    expect(sent).toEqual([]); // pixel set, but no access token saved: nothing leaves the server
  });

  it('the policy page tells visitors, and only the storefront may load the tags', async () => {
    expect(buildCsp({ tracking: true })).toContain('googletagmanager.com');
    expect(buildCsp({})).not.toContain('googletagmanager.com');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'celibery-site-'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><head><title>x</title></head><body><div id="root"></div></body></html>');
    const site1 = createApp({ serveClient: dir });
    const site = (await request(site1).get('/en')).headers['content-security-policy'];
    const adm = (await request(site1).get('/admin')).headers['content-security-policy'];
    fs.rmSync(dir, { recursive: true, force: true });
    expect(site).toContain('connect.facebook.net');
    expect(adm).not.toContain('connect.facebook.net');
    const p = await Page.findOne({ slug: 'privacy' }).lean();
    const text = (await request(app).get(`/api/pages/${p!.slug}`)).body.data.body.en as string;
    expect(text).toMatch(/Cookie settings/);
  });
});

describe('review request', () => {
  it('is offered for delivered orders only, with a neutral message', async () => {
    await Settings.updateOne({ key: 'store' }, { $set: { 'reviews.enabled': true } });
    const o = (await Order.findOne().lean())!;
    const url = `/api/admin/order-notifications/orders/${String(o._id)}/review-request`;
    expect((await admin.get(url)).body.data).toMatchObject({ available: false, reason: 'not_delivered', link: null });
    expect((await admin.post(`${url}/opened`)).status).toBe(422);
    await Order.updateOne({ _id: o._id }, { $set: { status: 'delivered' } });
    const v = (await admin.get(url)).body.data as { link: string; message: string };
    expect(v.link).toMatch(/^https:\/\/wa\.me\/966551234567\?text=/);
    expect(v.message).toContain(o.orderNumber);
    expect(v.message).not.toMatch(/discount|coupon|خصم|كوبون/i);
    expect((await admin.post(`${url}/opened`)).body.data.requestedAt).toBeTruthy();
    expect((await client().get(url)).status).toBe(401);
    expect(await Product.countDocuments({ _id: productId })).toBe(1);
  });
});
