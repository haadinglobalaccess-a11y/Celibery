import type { Request, Response } from 'express';
import { env } from '../../config/env';
import { Product, getSettings } from '../../models';
import { brandSpelling } from '../../lib/text';
import { esc } from './prerender';

/**
 * Google Merchant Center product feed (RSS 2.0), one per language: /merchant-feed-ar.xml and
 * /merchant-feed-en.xml. Same facts as the product pages (Google compares the two and rejects
 * mismatches): live price incl. VAT, stock, photos. Left out: sample products, and products
 * without a photo Google accepts (a photo is required, SVG is not supported).
 */

type Loc = { ar?: string | null; en?: string | null } | null | undefined;
type Lang = 'ar' | 'en';
type Field = [name: string, value: string];
type FeedProduct = {
  sku: string;
  slug: string;
  model?: string;
  gtin?: string;
  name?: Loc;
  shortDescription?: Loc;
  description?: Loc;
  price: number;
  compareAtPrice?: number | null;
  stock: number;
  images?: { url?: string }[];
  category?: { name?: Loc } | null;
  attributes?: { color?: { name?: Loc } | null } | null;
  availableFrom?: Date | null;
  availableUntil?: Date | null;
};

const text = (v: Loc, lang: Lang) =>
  brandSpelling(v?.[lang] || v?.[lang === 'ar' ? 'en' : 'ar'] || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[*#`]/g, '')
    // Characters XML does not allow would make the whole feed unreadable.
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export async function merchantFeed(req: Request, res: Response) {
  const lang: Lang = req.params.lang === 'en' ? 'en' : 'ar';
  const base = env.PUBLIC_SITE_URL.replace(/\/$/, '');
  const now = new Date();
  const [settings, products] = await Promise.all([
    getSettings(),
    Product.find({ status: 'active', dataSource: { $ne: 'demo' } })
      .select('sku slug model gtin name shortDescription description price compareAtPrice stock images category attributes.color availableFrom availableUntil')
      .populate('category', 'name')
      .sort({ sortOrder: 1, _id: 1 })
      .lean() as unknown as Promise<FeedProduct[]>,
  ]);
  const currency = (settings?.commerce as { currency?: string } | undefined)?.currency || 'SAR';
  const money = (halalas: number) => `${(halalas / 100).toFixed(2)} ${currency}`;

  const items = products.flatMap((p) => {
    const images = (p.images ?? [])
      .map((i) => i.url ?? '')
      .filter((u) => u && !/\.svg($|\?)/i.test(u))
      .map((u) => (/^https?:\/\//i.test(u) ? u : `${base}${u.startsWith('/') ? '' : '/'}${u}`));
    const title = text(p.name, lang);
    if (!images.length || !title || p.price <= 0) return [];
    const onSale = Boolean(p.compareAtPrice && p.compareAtPrice > p.price);
    const open = (!p.availableFrom || p.availableFrom <= now) && (!p.availableUntil || p.availableUntil >= now);
    const color = text(p.attributes?.color?.name, lang);
    const type = text(p.category?.name, lang);
    const fields: Field[] = [
      ['id', p.sku],
      ['title', title.slice(0, 150)],
      ['description', (text(p.description, lang) || text(p.shortDescription, lang) || title).slice(0, 5000)],
      ['link', `${base}/${lang}/p/${p.slug}`],
      ['image_link', images[0]],
      ...images.slice(1, 11).map((u): Field => ['additional_image_link', u]),
      ['availability', p.stock > 0 && open ? 'in_stock' : 'out_of_stock'],
      ['price', money(onSale ? p.compareAtPrice! : p.price)],
      ['condition', 'new'],
      ['brand', 'CELIBERY'],
      // Without a barcode (GTIN) and a model number, Google must be told so.
      ...(p.gtin ? [['gtin', p.gtin] as Field] : []),
      ...(p.model ? [['mpn', p.model] as Field] : p.gtin ? [] : [['identifier_exists', 'no'] as Field]),
    ];
    if (onSale) fields.push(['sale_price', money(p.price)]);
    if (type) fields.push(['product_type', type]);
    if (color) fields.push(['color', color]);
    return [`<item>\n${fields.map(([k, v]) => `<g:${k}>${esc(v)}</g:${k}>`).join('\n')}\n</item>`];
  });

  res.type('application/xml').setHeader('Cache-Control', 'public, max-age=300');
  res.send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n<channel>\n<title>CELIBERY</title>\n<link>${esc(`${base}/${lang}`)}</link>\n<description>${lang === 'ar' ? 'منتجات سيليبري' : 'CELIBERY products'}</description>\n${items.join('\n')}\n</channel>\n</rss>`,
  );
}
