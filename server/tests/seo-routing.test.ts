import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { env, isTemporaryHost } from '../src/config/env';
import { Page, Product } from '../src/models';
import { normalizePath, spaStatus } from '../src/modules/seo/route-status';
import { useDatabase } from './helpers';

useDatabase();

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

/** A single-server deployment serving a stand-in storefront build, as people (not crawlers) see it. */
let site: ReturnType<typeof createApp>;
const visit = (p: string) => request(site).get(p).set('User-Agent', CHROME).redirects(0);

beforeAll(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cel-seo-routing-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><head><title>CELIBERY</title></head><body><div id="root"></div></body></html>');
  site = createApp({ serveClient: dir });
});

describe('HTTP status of storefront pages for people (no soft 404s)', () => {
  it('real public pages answer 200 and are indexable', async () => {
    for (const p of ['/ar', '/en', '/en/shop', '/ar/bundles', '/en/faq', '/en/blog', '/en/about', '/en/contact', '/en/c/power-banks', '/en/p/demo-power-bank-10000']) {
      const r = await visit(p);
      expect(r.status, p).toBe(200);
      expect(r.text, p).toContain('<div id="root">');
      expect(r.headers['x-robots-tag'], p).toBeUndefined();
    }
  });

  it('unknown addresses and missing products, categories, articles and pages answer 404 (still the app page)', async () => {
    for (const p of ['/en/no-such-page', '/en/p/no-such-product', '/ar/c/no-such-category', '/en/blog/no-such-article', '/en/page/no-such-policy', '/en/collection/no-such-list', '/en/campaign/no-such-campaign', '/en/p/a/b', '/fr/shop', '/no-such-page']) {
      const r = await visit(p);
      expect(r.status, p).toBe(404);
      expect(r.text, p).toContain('<div id="root">');
      expect(r.headers['x-robots-tag'], p).toBe('noindex, follow');
    }
  });

  it('a product taken off sale stops answering 200', async () => {
    await Product.updateOne({ slug: 'demo-power-bank-10000' }, { $set: { status: 'archived' } });
    try {
      const { bumpPublicCacheVersion } = await import('../src/lib/public-cache');
      await bumpPublicCacheVersion();
      expect(await spaStatus('/p/demo-power-bank-10000')).toBe(404);
    } finally {
      await Product.updateOne({ slug: 'demo-power-bank-10000' }, { $set: { status: 'active' } });
    }
  });

  it('a policy not yet approved is shown (200) but noindex, for people and crawlers alike; once approved it is indexable', async () => {
    await Page.create({ slug: 'seo-draft-policy', title: { ar: 'سياسة', en: 'Draft policy' }, body: { ar: 'نص السياسة.', en: 'Policy text for customers.' }, status: 'draft' });
    try {
      expect((await visit('/en/page/seo-draft-policy')).status).toBe(200);
      const crawler = await request(site).get('/en/page/seo-draft-policy').set('User-Agent', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)');
      expect(crawler.status).toBe(200);
      expect(crawler.headers['x-robots-tag']).toBe('noindex, follow');
      expect(crawler.text).toContain('Policy text for customers.');
      await Page.updateOne({ slug: 'seo-draft-policy' }, { $set: { status: 'approved' } });
      const approved = await request(site).get('/en/page/seo-draft-policy').set('User-Agent', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)');
      expect(approved.headers['x-robots-tag']).toMatch(/^index/);
    } finally {
      await Page.deleteOne({ slug: 'seo-draft-policy' });
    }
  });

  it('customer pages are served (200) but never indexed', async () => {
    for (const p of ['/en/cart', '/en/checkout', '/en/checkout/return', '/en/login', '/en/register', '/en/account', '/en/account/orders/CEL-1001', '/en/track', '/en/search', '/en/wishlist']) {
      const r = await visit(p);
      expect(r.status, p).toBe(200);
      expect(r.headers['x-robots-tag'], p).toBe('noindex, follow');
    }
  });

  it('the language chooser, admin app and FAQ shortcut answer 200', async () => {
    for (const p of ['/', '/faq', '/admin', '/admin/products']) expect((await visit(p)).status, p).toBe(200);
  });

  it('API errors stay JSON 404s, not the app page', async () => {
    const r = await visit('/api/no-such-endpoint');
    expect(r.status).toBe(404);
    expect(r.headers['content-type']).toMatch(/json/);
  });
});

describe('URL normalisation (one address per page, one redirect at most)', () => {
  it('trailing slashes and capitals fold into the canonical path in a single 301', async () => {
    const cases: [string, string][] = [
      ['/EN/Shop/', '/en/shop'],
      ['/en/P/Demo-Power-Bank-10000', '/en/p/demo-power-bank-10000'],
      ['/AR', '/ar'],
      ['/en/shop/?page=2', '/en/shop?page=2'],
      ['/En/C/Power-Banks?sort=price_asc', '/en/c/power-banks?sort=price_asc'],
    ];
    for (const [from, to] of cases) {
      const r = await visit(from);
      expect(r.status, from).toBe(301);
      expect(r.headers.location, from).toBe(to);
      const next = await visit(to);
      expect(next.status, to).not.toBe(301); // never a chain
    }
  });

  it('private paths keep their case (order numbers, payment references); only the language is lowered', () => {
    expect(normalizePath('/en/account/orders/CEL-1001')).toBeNull();
    expect(normalizePath('/EN/account/orders/CEL-1001')).toBe('/en/account/orders/CEL-1001');
    expect(normalizePath('/en/sandbox-pay/AbC')).toBeNull();
    expect(normalizePath('/en/shop')).toBeNull();
    expect(normalizePath('/products/x')).toBeNull();
  });
});

describe('production domain configuration', () => {
  it('recognises temporary hosting domains so they are never taken for the canonical address', () => {
    for (const h of ['celibery.vercel.app', 'abc.hostingersite.com', 'x.up.railway.app', 'shop.onrender.com']) expect(isTemporaryHost(h), h).toBe(true);
    for (const h of ['celibery.com', 'www.celibery.sa', 'localhost']) expect(isTemporaryHost(h), h).toBe(false);
  });

  it('with CANONICAL_HOST_REDIRECT, pages on another host move to PUBLIC_SITE_URL; the API does not', async () => {
    const saved = { on: env.CANONICAL_HOST_REDIRECT, url: env.PUBLIC_SITE_URL };
    try {
      Object.assign(env, { CANONICAL_HOST_REDIRECT: true, PUBLIC_SITE_URL: 'https://www.example-store.test' });
      const app = createApp();
      const moved = await request(app).get('/en/shop?page=2').set('Host', 'temp.hostingersite.com').redirects(0);
      expect(moved.status).toBe(301);
      expect(moved.headers.location).toBe('https://www.example-store.test/en/shop?page=2');
      const same = await request(app).get('/robots.txt').set('Host', 'www.example-store.test').redirects(0);
      expect(same.status).toBe(200);
      expect(same.text).toContain('Sitemap: https://www.example-store.test/sitemap.xml');
      const api = await request(app).get('/api/health/live').set('Host', 'temp.hostingersite.com').redirects(0);
      expect(api.status).toBe(200);
    } finally {
      Object.assign(env, { CANONICAL_HOST_REDIRECT: saved.on, PUBLIC_SITE_URL: saved.url });
    }
  });
});
