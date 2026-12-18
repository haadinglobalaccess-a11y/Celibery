import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { BlogPost, Category, Product } from '../src/models';
import { addStarterPosts } from '../src/modules/blog/blog.service';
import { app, useDatabase } from './helpers';

useDatabase();

const add = async (sku: string, extra: Record<string, unknown> = {}) => {
  const cat = await Category.findOne({ slug: 'power-banks' }).lean();
  return Product.create({
    sku,
    slug: sku.toLowerCase(),
    category: cat!._id,
    name: { ar: `منتج ${sku}`, en: `Cable & ${sku}` },
    price: 7995,
    stock: 5,
    status: 'active',
    dataSource: 'client',
    images: [{ url: 'https://img.test/a.jpg' }, { url: 'https://img.test/b.jpg' }],
    ...extra,
  });
};

describe('Google Merchant Center feed', () => {
  it('lists real products with live price, sale price and stock; leaves out demo, draft and photo-less ones', async () => {
    await add('F-SALE', { model: 'CEL20', compareAtPrice: 9995 });
    await add('F-OUT', { stock: 0 });
    await add('F-NOPHOTO', { images: [{ url: 'https://img.test/a.svg' }] });
    await add('F-DRAFT', { status: 'draft' });
    const r = await request(app).get('/merchant-feed-en.xml');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('application/xml');
    const items = r.text.split('<item>').slice(1);
    expect(items).toHaveLength(2);
    const sale = items.find((i) => i.includes('<g:id>F-SALE<'))!;
    expect(sale).toContain('<g:title>Cable &amp; F-SALE</g:title>');
    expect(sale).toContain('<g:price>99.95 SAR</g:price>');
    expect(sale).toContain('<g:sale_price>79.95 SAR</g:sale_price>');
    expect(sale).toContain('<g:availability>in_stock</g:availability>');
    expect(sale).toContain('<g:mpn>CEL20</g:mpn>');
    expect(sale).toContain('<g:additional_image_link>https://img.test/b.jpg</g:additional_image_link>');
    expect(sale).toMatch(/<g:link>https?:\/\/[^<]+\/en\/p\/f-sale<\/g:link>/);
    const out = items.find((i) => i.includes('<g:id>F-OUT<'))!;
    expect(out).toContain('<g:availability>out_of_stock</g:availability>');
    expect(out).toContain('<g:identifier_exists>no</g:identifier_exists>');
    expect(out).not.toContain('sale_price');
    expect((await request(app).get('/merchant-feed-ar.xml')).text).toContain('<g:title>منتج F-SALE</g:title>');
  });

  it('guides about flying link only power banks within the flight limit', async () => {
    const ok = await add('PB-20', { attributes: { capacityMah: 20000 } });
    await add('PB-50', { attributes: { capacityMah: 50000 }, featured: true });
    await addStarterPosts();
    for (const slug of ['best-power-bank-for-umrah', 'power-bank-flight-rules-saudi-arabia']) {
      const post = await BlogPost.findOne({ slug }).lean();
      expect(post!.status).toBe('draft');
      expect(post!.relatedProducts.map(String)).toEqual([String(ok._id)]);
    }
  });
});
