/**
 * SEO quality gate: crawls every URL in /sitemap.xml the way Googlebot sees it (server-rendered
 * page) and fails on the problems that cost rankings: missing or duplicate titles and meta
 * descriptions, wrong canonical, accidental noindex, missing or repeated H1, images without alt
 * text, invalid JSON-LD, and internal links that lead to a 404.
 */
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env';
import { Category, Product } from '../src/models';
import { app, createStaff, useDatabase } from './helpers';

useDatabase();

const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const bot = (p: string) => request(app).get(p).set('User-Agent', GOOGLEBOT).redirects(0);

type Page = { loc: string; path: string; status: number; html: string; robots: string };

const pick = (html: string, re: RegExp) => re.exec(html)?.[1] ?? null;
const all = (html: string, re: RegExp) => [...html.matchAll(re)].map((m) => m[1]);
const unescape = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

describe('SEO quality of every page in the sitemap', () => {
  const base = env.PUBLIC_SITE_URL.replace(/\/$/, '');
  let pages: Page[] = [];

  beforeAll(async () => {
    // Two real (non-sample) products in different categories, as a store would have.
    const admin = await createStaff('admin');
    const [pb, cb] = await Promise.all([Category.findOne({ slug: 'power-banks' }).lean(), Category.findOne({ slug: 'cables' }).lean()]);
    for (const [cat, sku, slug, en, ar] of [
      [pb, 'Q-PB-20', 'celibery-power-bank-20000mah-cel20', 'CELIBERY Power Bank 20,000mAh 22.5W CEL20', 'باور بانك سليبري 20000 مللي أمبير'],
      [cb, 'Q-CB-1', 'celibery-usb-c-cable-1m-cel012', 'CELIBERY USB-C Fast Cable 1m CEL012', 'كابل سليبري USB-C سريع 1 متر'],
    ] as const) {
      const r = await admin.post('/api/admin/products').send({
        sku,
        slug,
        category: String(cat!._id),
        price: 89,
        stock: 9,
        status: 'active',
        name: { ar, en },
        shortDescription: { ar: `${ar} للاستخدام اليومي.`, en: `${en} for everyday charging.` },
        images: [{ url: `https://res.cloudinary.com/x/image/upload/${sku}.jpg`, alt: { ar: '', en: '' } }],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      await Product.updateOne({ slug }, { $set: { dataSource: 'client' } });
    }
    const sm = await request(app).get('/sitemap.xml');
    expect(sm.status).toBe(200);
    const locs = all(sm.text, /<loc>([^<]+)<\/loc>/g).map(unescape);
    expect(locs.length).toBeGreaterThan(10);
    pages = await Promise.all(
      locs.map(async (loc) => {
        expect(loc.startsWith(`${base}/`), loc).toBe(true);
        const path = loc.slice(base.length);
        const r = await bot(path);
        return { loc, path, status: r.status, html: r.text, robots: String(r.headers['x-robots-tag'] ?? '') };
      }),
    );
  });

  it('every sitemap URL answers 200, indexable, with a canonical pointing to itself', () => {
    for (const p of pages) {
      expect(p.status, p.path).toBe(200);
      expect(p.robots, p.path).toMatch(/^index/);
      expect(p.html, p.path).not.toContain('name="robots" content="noindex');
      expect(unescape(pick(p.html, /<link rel="canonical" href="([^"]+)">/) ?? ''), p.path).toBe(p.loc);
      for (const l of ['ar-SA', 'en-SA', 'x-default']) expect(p.html, `${p.path} ${l}`).toContain(`hreflang="${l}"`);
    }
  });

  it('titles and meta descriptions exist, fit a search result and are unique', () => {
    const titles = new Map<string, string>();
    const descs = new Map<string, string>();
    for (const p of pages) {
      expect(all(p.html, /<title>([^<]*)<\/title>/g).length, p.path).toBe(1);
      const title = unescape(pick(p.html, /<title>([^<]*)<\/title>/) ?? '');
      const desc = unescape(pick(p.html, /<meta name="description" content="([^"]*)">/) ?? '');
      expect(title.length, `${p.path} title "${title}"`).toBeGreaterThan(10);
      expect(title.length, `${p.path} title "${title}"`).toBeLessThanOrEqual(75);
      expect(desc.length, `${p.path} description "${desc}"`).toBeGreaterThanOrEqual(40);
      expect(desc.length, `${p.path} description`).toBeLessThanOrEqual(160);
      expect(titles.get(title), `duplicate title "${title}"`).toBeUndefined();
      expect(descs.get(desc), `duplicate description "${desc}"`).toBeUndefined();
      titles.set(title, p.path);
      descs.set(desc, p.path);
    }
  });

  it('one H1 per page, alt text on every image, valid structured data', () => {
    for (const p of pages) {
      expect(all(p.html, /<h1[ >]()/g).length, `${p.path} H1 count`).toBe(1);
      for (const img of all(p.html, /(<img\b[^>]*>)/g)) expect(img, `${p.path} image without alt`).toMatch(/\balt="[^"]+"/);
      const ld = pick(p.html, /<script type="application\/ld\+json" id="celibery-ssr-ld"[^>]*>([\s\S]*?)<\/script>/);
      expect(ld, `${p.path} JSON-LD`).not.toBeNull();
      const graph = (JSON.parse(ld!) as { '@graph': { '@type': string; '@id'?: string }[] })['@graph'];
      expect(graph.some((n) => n['@type'] === 'Organization'), p.path).toBe(true);
      // Every @id reference in the graph resolves to a node on the same page.
      const ids = new Set(graph.map((n) => n['@id']).filter(Boolean));
      for (const ref of all(ld!, /\{"@id":"([^"]+)"\}/g)) expect(ids.has(ref), `${p.path} dangling ${ref}`).toBe(true);
    }
  });

  it('internal links never lead to a missing page', async () => {
    const hrefs = new Set<string>();
    for (const p of pages) for (const h of all(p.html, /href="([^"]+)"/g)) if (h.startsWith(`${base}/ar`) || h.startsWith(`${base}/en`)) hrefs.add(unescape(h).slice(base.length));
    expect(hrefs.size).toBeGreaterThan(10);
    const broken: string[] = [];
    await Promise.all(
      [...hrefs].map(async (h) => {
        const r = await bot(h);
        if (r.status >= 400) broken.push(`${h} → ${r.status}`);
      }),
    );
    expect(broken).toEqual([]);
  });

  it('every active real product and every category with products is in the sitemap', async () => {
    const paths = new Set(pages.map((p) => p.path));
    const real = await Product.find({ status: 'active', dataSource: { $ne: 'demo' } }).select('slug').lean();
    for (const p of real) for (const l of ['ar', 'en']) expect(paths.has(`/${l}/p/${p.slug}`), p.slug).toBe(true);
    for (const l of ['ar', 'en']) {
      expect(paths.has(`/${l}/c/power-banks`)).toBe(true);
      expect(paths.has(`/${l}/c/cables`)).toBe(true);
    }
  });
});
