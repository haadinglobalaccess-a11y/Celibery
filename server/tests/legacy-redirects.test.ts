import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { Category, Product } from '../src/models';
import { app, createStaff, useDatabase } from './helpers';

useDatabase();

const get = (p: string) => request(app).get(p).redirects(0);

describe('old Shopify URLs redirect permanently to the new storefront (SEO migration)', () => {
  const handle = 'cel-10-22-5w-10000-mah-powerbank';
  beforeAll(async () => {
    const admin = await createStaff('admin');
    const cat = await Category.findOne({ slug: 'power-banks' }).lean();
    const r = await admin.post('/api/admin/products').send({
      sku: 'LEG-PB-10',
      slug: handle,
      model: 'CEL10',
      category: String(cat!._id),
      price: 99,
      stock: 5,
      status: 'active',
      name: { ar: 'باور بانك', en: 'Power Bank 10,000mAh CEL10' },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await admin.post('/api/admin/products').send({
      sku: 'LEG-DRAFT',
      slug: 'old-draft-product',
      category: String(cat!._id),
      price: 10,
      stock: 1,
      status: 'draft',
      name: { ar: 'مسودة', en: 'Draft' },
    });
  });

  it('product handles (also nested under a collection) go to the English product page', async () => {
    for (const p of [`/products/${handle}`, `/products/${handle}/`, `/collections/power-banks/products/${handle}`]) {
      const r = await get(p);
      expect(r.status, p).toBe(301);
      expect(r.headers.location).toBe(`/en/p/${handle}`);
    }
  });

  it('a removed product of this store goes to the same model, else its category, in the same language', async () => {
    let r = await get('/ar/p/celibery-power-bank-10-000mah-cel10');
    expect(r.status).toBe(301);
    expect(r.headers.location).toBe(`/ar/p/${handle}`);
    r = await get('/en/p/celibery-power-bank-20-000mah-cel20?utm_source=meta');
    expect(r.status).toBe(301);
    expect(r.headers.location).toBe('/en/c/power-banks?utm_source=meta');
    // A live product page, and a draft, are left alone.
    expect((await get(`/en/p/${handle}`)).status).not.toBe(301);
    expect((await get('/en/p/some-unknown-thing')).status).not.toBe(301);
  });

  it('drops Shopify parameters but keeps campaign tags', async () => {
    const r = await get(`/products/${handle}?variant=4455&utm_source=instagram`);
    expect(r.status).toBe(301);
    expect(r.headers.location).toBe(`/en/p/${handle}?utm_source=instagram`);
  });

  it('collections, pages, policies and the blog map to their new pages', async () => {
    const cases: [string, string][] = [
      ['/collections/power-banks', '/en/c/power-banks'],
      ['/collections/cables', '/en/c/cables'],
      ['/collections/packages', '/en/bundles'],
      ['/collections/frontpage', '/en'],
      ['/collections/all', '/en/shop'],
      ['/pages/about-us', '/en/about'],
      ['/pages/contact', '/en/contact'],
      ['/pages/home', '/en'],
      ['/policies/refund-policy', '/en/page/refunds'],
      ['/policies/privacy-policy', '/en/page/privacy'],
      ['/policies/shipping-policy', '/en/page/shipping'],
      ['/policies/terms-of-service', '/en/page/terms'],
      ['/blogs/news', '/en/blog'],
      ['/search?q=charger', '/en/search?q=charger'],
    ];
    for (const [from, to] of cases) {
      const r = await get(from);
      expect(r.status, from).toBe(301);
      expect(r.headers.location, from).toBe(to);
    }
  });

  it('old handles that differ from the new slug find the product by its model code, else its category', async () => {
    const cases: [string, string][] = [
      // same model (CEL10), different handle, Arabic words in it (percent-encoded as browsers send it)
      [`/products/${encodeURIComponent('cel-10-باور-بانك-10000-مللي-أمبير')}`, `/en/p/${handle}`],
      ['/collections/all/products/celibery-cel-10-slim', `/en/p/${handle}`],
      // no product with that model any more: the matching category, from English or Arabic words
      ['/products/cel-104-power-bank-10000-mah-white', '/en/c/power-banks'],
      [`/products/${encodeURIComponent('شاحن-سيارة-فائق-السرعة-100-وات')}`, '/en/c/car-essentials'],
      ['/products/lightning-male-to-usb3-0-female-adapter-otg-cable-card-reader', '/en/c/cables'],
      ['/products/celibery-luxury-accessory-kit-complete-mobile-essentials-bundle', '/en/bundles'],
    ];
    for (const [from, to] of cases) {
      const r = await get(from);
      expect(r.status, from).toBe(301);
      expect(r.headers.location, from).toBe(to);
    }
  });

  it('an old URL with no live page answers 404 (no soft-404 redirect to the homepage)', async () => {
    for (const p of ['/products/never-existed', '/products/old-draft-product', '/collections/no-such-collection', '/blogs/news/missing-post', '/pages/unknown']) {
      const r = await get(p);
      expect(r.status, p).toBe(404);
      expect(r.headers['x-robots-tag'], p).toBe('noindex');
    }
  });

  it('leaves the API and new storefront paths alone', async () => {
    expect((await get('/api/health/live')).status).toBe(200);
    expect(await Product.exists({ slug: handle })).toBeTruthy();
  });
});
