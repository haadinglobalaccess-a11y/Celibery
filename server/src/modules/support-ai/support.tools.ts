/**
 * Storefront Customer Support tools — a SEPARATE registry from the Admin Store Manager (it does not
 * import modules/ai/tools.ts). Every tool is read-only and limited to:
 *  - the public catalogue as the storefront shows it (active products, prices, availability — never
 *    stock counts, costs or anything unpublished);
 *  - store information configured in Admin (delivery, payment methods, policy pages, FAQ, contact);
 *  - the signed-in customer's OWN orders (identity from the server session, never from the chat);
 *  - a guest's order only after verification with the order's email or phone (limited view, no
 *    address or contact details; failed attempts are capped per conversation).
 * No tool can change products, prices, stock, orders or settings, or read revenue or other customers.
 */
import { z } from 'zod';
import type { Options } from 'express-rate-limit';
import { escapeRegex } from '../../lib/http';
import { MongoRateLimitStore } from '../../lib/rate-limit-store';
import { securityEvent } from '../../lib/security-log';
import { cleanLocLine, cleanLocRich } from '../../lib/text';
import { normalizeSaudiPhone } from '../../integrations/notifications';
import { Category, Order, Page, Product, getSettings } from '../../models';
import { listCategories } from '../catalog/catalog.service';
import { publicFaqPage } from '../faq/faq.service';
import { policyVars, renderPolicyText } from '../catalog/policy-vars';
import { availablePaymentMethods } from '../payments/payment.service';
import { returnOptions } from '../returns/return.service';
import type { JsonSchema, ToolSpec } from '../ai/providers';

// ---- Blocks shown in the storefront chat ---------------------------------------------------------
export type ProductCardBlock = { slug: string; name: string; image: string; price: number; compareAt: number | null; available: boolean; lowStock: boolean; url: string; highlights: string[] };
export type SupportBlock =
  | { type: 'products'; items: ProductCardBlock[] }
  | { type: 'order'; orderNumber: string; status: string; paymentStatus: string; total: number; placedAt: Date; items: { name: string; quantity: number }[]; tracking: { courier?: string; number?: string; url?: string } | null; url?: string; returns?: { eligible: boolean; windowDays: number } }
  | { type: 'orders'; items: { orderNumber: string; status: string; total: number; placedAt: Date; url: string }[] }
  | { type: 'escalation'; whatsapp: string | null; email: string | null; tickets: boolean; hours: string; reason: string }
  | { type: 'links'; title: string; items: { label: string; url: string }[] }
  | { type: 'signin'; reason: string };

export type SupportContext = {
  /** From the verified session only. */
  customerId?: string;
  lang: 'ar' | 'en';
  /** Visitor IP (req.ip): failed order verifications are also capped per IP across conversations. */
  ip?: string;
  /** Failed guest order verifications so far in this conversation. */
  verifyFailures: number;
  onVerifyFailure: () => Promise<void>;
  onEscalate: () => Promise<void>;
  support: { channels: { whatsapp: boolean; email: boolean; tickets: boolean }; hours: { ar?: string | null; en?: string | null } };
};
export type SupportToolResult = { llm: unknown; blocks: SupportBlock[] };
type SupportTool<A> = { name: string; description: string; parameters: JsonSchema; schema: z.ZodType<A>; signedIn?: boolean; guestOnly?: boolean; run: (a: A, ctx: SupportContext) => Promise<SupportToolResult> };

export class SupportToolError extends Error {}

const MAX_VERIFY_FAILURES = 5;
/**
 * The per-conversation cap alone is bypassed by starting a new conversation, which would make the
 * chat a faster order-number/contact oracle than GET /orders/track (30 per 15 min per IP). Failed
 * checks are therefore also counted per visitor IP in the shared rate-limit store.
 */
const MAX_VERIFY_FAILURES_PER_IP = 10;
const verifyFailuresByIp = new MongoRateLimitStore('rl:support-verify');
verifyFailuresByIp.init({ windowMs: 60 * 60_000 } as Options);
const toSar = (h: number | null | undefined) => Math.round(Number(h ?? 0)) / 100;
type Loc = { ar?: string | null; en?: string | null } | null | undefined;
const L = (l: Loc, lang: 'ar' | 'en') => (lang === 'ar' ? l?.ar || l?.en : l?.en || l?.ar) || '';
const plain = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/[*_#>`]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();

const PRODUCT_FIELDS = 'slug sku model name shortDescription description images price compareAtPrice stock lowStockThreshold attributes specs tags warrantyMonths category series status isBundle';

type P = Record<string, unknown> & { slug: string; name: Loc; price: number; compareAtPrice?: number | null; stock: number; lowStockThreshold?: number | null; images?: { url: string }[]; attributes?: { capacityMah?: number; powerW?: number; connectors?: string[]; color?: { name?: Loc } }; shortDescription?: Loc };

function highlights(p: P, lang: 'ar' | 'en') {
  const a = p.attributes ?? {};
  const out: string[] = [];
  if (a.capacityMah) out.push(`${a.capacityMah.toLocaleString('en-US')} mAh`);
  if (a.powerW) out.push(`${a.powerW}W`);
  if (a.connectors?.length) out.push(a.connectors.join(' · '));
  const color = L(a.color?.name, lang);
  if (color) out.push(color);
  return out;
}

async function card(p: P, lang: 'ar' | 'en', lowDefault: number): Promise<ProductCardBlock> {
  const threshold = p.lowStockThreshold ?? lowDefault;
  const compareAt = p.compareAtPrice && p.compareAtPrice > p.price ? p.compareAtPrice : null;
  return {
    slug: p.slug,
    name: L(cleanLocLine(p.name as never) as Loc, lang),
    image: p.images?.[0]?.url ?? '',
    price: p.price,
    compareAt,
    available: p.stock > 0,
    lowStock: p.stock > 0 && p.stock <= threshold,
    url: `/${lang}/p/${p.slug}`,
    highlights: highlights(p, lang),
  };
}

/** What the model sees about a product: public facts only (availability, never the stock count). */
function productFacts(c: ProductCardBlock, p: P, lang: 'ar' | 'en') {
  return {
    name: c.name,
    priceSar: toSar(c.price),
    wasPriceSar: c.compareAt ? toSar(c.compareAt) : undefined,
    availability: !c.available ? 'out of stock' : c.lowStock ? 'in stock (only a few left)' : 'in stock',
    link: c.url,
    highlights: c.highlights,
    summary: plain(L(p.shortDescription, lang)).slice(0, 240),
  };
}

async function lowDefault() {
  const s = await getSettings();
  return s?.commerce?.lowStockThreshold ?? 5;
}

async function findActiveProduct(ref: string) {
  const v = ref.trim();
  const exact = await Product.findOne({ status: 'active', $or: [{ slug: v.toLowerCase() }, { sku: v.toUpperCase() }, { model: v }] }).select(PRODUCT_FIELDS).lean<P>();
  if (exact) return exact;
  const rx = new RegExp(escapeRegex(v), 'i');
  const found = await Product.find({ status: 'active', $or: [{ 'name.en': rx }, { 'name.ar': rx }, { model: rx }] }).select(PRODUCT_FIELDS).limit(5).lean<P[]>();
  if (found.length === 1) return found[0];
  if (!found.length) throw new SupportToolError(`No product in the store matches "${v}".`);
  throw new SupportToolError(`Several products match "${v}": ${found.map((p) => L(p.name, 'en')).join('; ')}. Ask the customer which one.`);
}

// ---- Catalogue ------------------------------------------------------------------------------------

const searchSchema = z.object({
  query: z.string().trim().max(120).default(''),
  category: z.string().trim().max(80).optional(),
  minPriceSar: z.number().min(0).optional(),
  maxPriceSar: z.number().min(0).optional(),
  inStockOnly: z.boolean().default(false),
  limit: z.number().int().min(1).max(8).default(4),
});
const searchProducts: SupportTool<z.infer<typeof searchSchema>> = {
  name: 'find_products',
  description:
    'Searches the CELIBERY catalogue (active products only) by need or keywords (e.g. "power bank travel", "wireless headphones", "65W charger"), optional category slug, price range in SAR and in-stock filter. Returns real names, prices, availability and product links; the customer sees product cards.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Keywords from the customer need (English or Arabic)' },
      category: { type: 'string', description: 'Category slug from list_categories (optional)' },
      minPriceSar: { type: 'number' },
      maxPriceSar: { type: 'number' },
      inStockOnly: { type: 'boolean' },
      limit: { type: 'integer', description: '1–8, default 4' },
    },
  },
  schema: searchSchema,
  async run(a, ctx) {
    const filter: Record<string, unknown> = { status: 'active' };
    if (a.category) {
      const cat = await Category.findOne({ slug: a.category.toLowerCase(), active: true }).select('_id').lean();
      if (!cat) throw new SupportToolError(`Unknown category "${a.category}" — call list_categories.`);
      filter.category = cat._id;
    }
    if (a.minPriceSar != null || a.maxPriceSar != null) filter.price = { ...(a.minPriceSar != null ? { $gte: Math.round(a.minPriceSar * 100) } : {}), ...(a.maxPriceSar != null ? { $lte: Math.round(a.maxPriceSar * 100) } : {}) };
    if (a.inStockOnly) filter.stock = { $gt: 0 };
    const words = a.query
      .toLowerCase()
      .split(/[\s,]+/)
      .filter((w) => w.length >= 2)
      .slice(0, 6);
    if (words.length) {
      filter.$or = words.flatMap((w) => {
        const rx = new RegExp(escapeRegex(w), 'i');
        return [{ 'name.en': rx }, { 'name.ar': rx }, { 'shortDescription.en': rx }, { 'shortDescription.ar': rx }, { tags: rx }, { model: rx }, { series: rx }];
      });
    }
    const rows = await Product.find(filter).select(PRODUCT_FIELDS).limit(60).lean<P[]>();
    const text = (p: P) => `${L(p.name, 'en')} ${L(p.name, 'ar')} ${L(p.shortDescription, 'en')} ${L(p.shortDescription, 'ar')} ${(p.tags as string[] | undefined)?.join(' ') ?? ''} ${p.model ?? ''}`.toLowerCase();
    const scored = rows
      .map((p) => ({ p, score: words.reduce((s, w) => s + (text(p).includes(w) ? 1 : 0), 0) + (p.stock > 0 ? 0.5 : 0) }))
      .sort((x, y) => y.score - x.score)
      .slice(0, a.limit);
    const low = await lowDefault();
    const cards = await Promise.all(scored.map((s) => card(s.p, ctx.lang, low)));
    return {
      blocks: cards.length ? [{ type: 'products', items: cards }] : [],
      llm: cards.length ? { products: cards.map((c, i) => productFacts(c, scored[i].p, ctx.lang)), note: 'Prices are in SAR including VAT; the storefront may display them converted to the visitor\'s currency.' } : { products: [], note: 'No matching products. Suggest list_categories or different words; never invent products.' },
    };
  },
};

const productSchema = z.object({ product: z.string().trim().min(1).max(120) });
const getProduct: SupportTool<z.infer<typeof productSchema>> = {
  name: 'get_product',
  description: 'Full public details of one product (by name, model, SKU or link slug): description, specifications, price, availability, warranty and link.',
  parameters: { type: 'object', properties: { product: { type: 'string' } }, required: ['product'] },
  schema: productSchema,
  async run(a, ctx) {
    const p = await findActiveProduct(a.product);
    const s = await getSettings();
    const c = await card(p, ctx.lang, s?.commerce?.lowStockThreshold ?? 5);
    const warranty = s?.commerce?.warrantyEnabled ? ((p.warrantyMonths as number | undefined) ?? s?.commerce?.warrantyMonths ?? 0) : 0;
    const specs = ((p.specs as { label?: Loc; value?: Loc }[] | undefined) ?? []).map((x) => `${L(cleanLocLine(x.label as never) as Loc, ctx.lang)}: ${L(cleanLocLine(x.value as never) as Loc, ctx.lang)}`).slice(0, 20);
    return {
      blocks: [{ type: 'products', items: [c] }],
      llm: { ...productFacts(c, p, ctx.lang), description: plain(L(cleanLocRich(p.description as never) as Loc, ctx.lang)).slice(0, 1400), specifications: specs, warrantyMonths: warranty || null, bundle: Boolean(p.isBundle) },
    };
  },
};

const compareSchema = z.object({ products: z.array(z.string().trim().min(1).max(120)).min(2).max(4) });
const compareProducts: SupportTool<z.infer<typeof compareSchema>> = {
  name: 'compare_products',
  description: 'Compares 2–4 products side by side (price, availability, key specifications).',
  parameters: { type: 'object', properties: { products: { type: 'array', items: { type: 'string' }, description: 'Product names, models or slugs' } }, required: ['products'] },
  schema: compareSchema,
  async run(a, ctx) {
    const list = await Promise.all(a.products.map((r) => findActiveProduct(r)));
    const low = await lowDefault();
    const cards = await Promise.all(list.map((p) => card(p, ctx.lang, low)));
    return {
      blocks: [{ type: 'products', items: cards }],
      llm: {
        products: list.map((p, i) => ({
          ...productFacts(cards[i], p, ctx.lang),
          specifications: ((p.specs as { label?: Loc; value?: Loc }[] | undefined) ?? []).map((x) => `${L(x.label, ctx.lang)}: ${L(x.value, ctx.lang)}`).slice(0, 12),
        })),
      },
    };
  },
};

const empty = z.object({}).passthrough().transform(() => ({})) as unknown as z.ZodType<Record<string, never>>;
const listCats: SupportTool<Record<string, never>> = {
  name: 'list_categories',
  description: 'The store\'s product categories with their slugs and number of products.',
  parameters: { type: 'object', properties: {} },
  schema: empty,
  async run(_a, ctx) {
    const cats = (await listCategories()) as { slug: string; name: Loc; productCount: number }[];
    return {
      blocks: [{ type: 'links', title: ctx.lang === 'ar' ? 'الفئات' : 'Categories', items: cats.filter((c) => c.productCount > 0).map((c) => ({ label: L(c.name, ctx.lang), url: `/${ctx.lang}/c/${c.slug}` })) }],
      llm: { categories: cats.map((c) => ({ slug: c.slug, name: L(c.name, ctx.lang), products: c.productCount })) },
    };
  },
};

// ---- Store information ---------------------------------------------------------------------------

const TOPICS = ['shipping', 'payment', 'returns', 'refunds', 'warranty', 'privacy', 'terms', 'contact'] as const;
const PAGE_FOR: Record<string, string[]> = { shipping: ['shipping'], returns: ['returns'], refunds: ['refund', 'returns'], warranty: ['warranty'], privacy: ['privacy'], terms: ['terms'] };
const infoSchema = z.object({ topic: z.enum(TOPICS) });
const storeInfo: SupportTool<z.infer<typeof infoSchema>> = {
  name: 'store_info',
  description: 'Official store information configured by CELIBERY: shipping (fees, free delivery, delivery time, courier, cash on delivery rules), payment methods, returns, refunds, warranty, privacy, terms, contact. Use it before answering any policy question.',
  parameters: { type: 'object', properties: { topic: { type: 'string', enum: [...TOPICS] } }, required: ['topic'] },
  schema: infoSchema,
  async run(a, ctx) {
    const s = await getSettings();
    const c = s?.commerce;
    const out: Record<string, unknown> = { topic: a.topic };
    const links: { label: string; url: string }[] = [];
    if (a.topic === 'shipping') {
      out.delivery = {
        available: c?.shippingAvailable !== false,
        freeDelivery: Boolean(c?.freeDelivery),
        deliveryFeeSar: c?.freeDelivery ? 0 : toSar(c?.deliveryFee),
        freeDeliveryFromSar: c?.freeDelivery ? null : c?.freeDeliveryThreshold ? toSar(c.freeDeliveryThreshold) : null,
        estimatedDelivery: L(c?.estimatedDelivery as Loc, ctx.lang) || 'not specified by the store',
        courier: c?.courierName || 'not specified',
        cashOnDelivery: c?.codEnabled ? { minOrderSar: c?.codMinOrderTotal ? toSar(c.codMinOrderTotal) : null, maxOrderSar: c?.codMaxOrderTotal ? toSar(c.codMaxOrderTotal) : null, feeSar: toSar(c?.codFee), limitedToCities: (c?.codAllowedCities ?? []).length > 0 } : 'not available',
      };
    }
    if (a.topic === 'payment') {
      const m = availablePaymentMethods(s as never);
      out.paymentMethods = [m.card ? 'mada / Visa / Mastercard' : null, m.applepay ? 'Apple Pay' : null, m.stcpay ? 'STC Pay' : null, m.tabby ? 'Tabby (pay later in instalments)' : null, m.cod ? 'Cash on delivery (rules apply)' : null].filter(Boolean);
    }
    if (a.topic === 'returns') out.returnWindowDays = c?.returnWindowDays ?? null;
    if (a.topic === 'warranty') out.warranty = c?.warrantyEnabled ? `${c?.warrantyMonths ?? 0} months` : 'not offered by default';
    if (a.topic === 'contact') {
      const b = s?.business;
      out.contact = {
        whatsapp: b?.whatsappNumber && ctx.support.channels.whatsapp ? `+${String(b.whatsappNumber).replace(/\D/g, '')}` : null,
        email: b?.email && ctx.support.channels.email ? b.email : null,
        phone: b?.phone || null,
        supportHours: L(ctx.support.hours as Loc, ctx.lang) || null,
      };
    }
    const slugs = PAGE_FOR[a.topic];
    if (slugs) {
      const page = await Page.findOne({ slug: { $in: slugs } }).select('slug title body status').lean();
      if (page) {
        out.policy = {
          title: L(page.title as Loc, ctx.lang),
          approved: page.status === 'approved',
          text: plain(renderPolicyText(L(page.body as Loc, ctx.lang), await policyVars(ctx.lang))).slice(0, 2000),
          note: page.status === 'approved' ? undefined : 'This policy page is still a DRAFT awaiting the store\'s approval: present it as current information that may change, make no promises beyond it, and offer human support for specific cases.',
        };
        links.push({ label: L(page.title as Loc, ctx.lang), url: `/${ctx.lang}/page/${page.slug}` });
      } else out.policy = 'No policy page is published for this topic — do not guess; offer human support.';
    }
    return { blocks: links.length ? [{ type: 'links', title: ctx.lang === 'ar' ? 'السياسة' : 'Policy', items: links }] : [], llm: out };
  },
};

const faqSchema = z.object({ query: z.string().trim().min(2).max(200) });
const searchFaq: SupportTool<z.infer<typeof faqSchema>> = {
  name: 'search_faq',
  description: 'Searches the store\'s published FAQ for an answer.',
  parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  schema: faqSchema,
  async run(a, ctx) {
    const page = await publicFaqPage();
    const words = a.query.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
    const items = (page.items as { question: Loc; answer: Loc }[])
      .map((f) => {
        const t = `${L(f.question, 'en')} ${L(f.question, 'ar')} ${L(f.answer, 'en')} ${L(f.answer, 'ar')}`.toLowerCase();
        return { f, score: words.reduce((s, w) => s + (t.includes(w) ? 1 : 0), 0) };
      })
      .filter((x) => x.score > 0)
      .sort((x, y) => y.score - x.score)
      .slice(0, 4);
    return {
      blocks: items.length ? [{ type: 'links', title: 'FAQ', items: [{ label: ctx.lang === 'ar' ? 'الأسئلة الشائعة' : 'All FAQs', url: `/${ctx.lang}/faq` }] }] : [],
      llm: { matches: items.map((x) => ({ question: L(x.f.question, ctx.lang), answer: plain(L(x.f.answer, ctx.lang)).slice(0, 800) })) },
    };
  },
};

// ---- Orders --------------------------------------------------------------------------------------

type OrderLean = { _id: unknown; orderNumber: string; status: string; paymentStatus: string; total: number; createdAt?: Date; items: { name: Loc; quantity: number }[]; delivery?: { courier?: string; trackingNumber?: string; trackingUrl?: string; estimatedDelivery?: Loc } | null; history?: { status: string; at?: Date; visibleToCustomer?: boolean; note?: string }[] };

function orderBlock(o: OrderLean, lang: 'ar' | 'en', url?: string, returns?: { eligible: boolean; windowDays: number }): SupportBlock {
  return {
    type: 'order',
    orderNumber: o.orderNumber,
    status: o.status,
    paymentStatus: o.paymentStatus,
    total: o.total,
    placedAt: o.createdAt as Date,
    items: o.items.map((i) => ({ name: L(i.name, lang), quantity: i.quantity })),
    tracking: o.delivery?.trackingNumber ? { courier: o.delivery.courier, number: o.delivery.trackingNumber, url: o.delivery.trackingUrl } : null,
    url,
    returns,
  };
}
const orderFacts = (o: OrderLean, lang: 'ar' | 'en') => ({
  orderNumber: o.orderNumber,
  placedAt: o.createdAt,
  status: o.status,
  paymentStatus: o.paymentStatus,
  totalSar: toSar(o.total),
  items: o.items.map((i) => ({ name: L(i.name, lang), quantity: i.quantity })),
  delivery: { courier: o.delivery?.courier || null, trackingNumber: o.delivery?.trackingNumber || null, estimatedDelivery: L(o.delivery?.estimatedDelivery, lang) || null },
  history: (o.history ?? []).filter((h) => h.visibleToCustomer).map((h) => ({ status: h.status, at: h.at })),
});
const ORDER_FIELDS = 'orderNumber status paymentStatus total createdAt items.name items.quantity delivery history customer contact.email contact.phone';

const myOrdersSchema = z.object({ limit: z.number().int().min(1).max(10).default(5) });
const myOrders: SupportTool<z.infer<typeof myOrdersSchema>> = {
  name: 'my_orders',
  description: 'The signed-in customer\'s own recent orders (newest first) with status and totals.',
  parameters: { type: 'object', properties: { limit: { type: 'integer', description: '1–10, default 5' } } },
  schema: myOrdersSchema,
  signedIn: true,
  async run(a, ctx) {
    const rows = await Order.find({ customer: ctx.customerId }).select(ORDER_FIELDS).sort({ createdAt: -1 }).limit(a.limit).lean<OrderLean[]>();
    return {
      blocks: rows.length ? [{ type: 'orders', items: rows.map((o) => ({ orderNumber: o.orderNumber, status: o.status, total: o.total, placedAt: o.createdAt as Date, url: `/${ctx.lang}/account/orders/${o.orderNumber}` })) }] : [],
      llm: { orders: rows.map((o) => orderFacts(o, ctx.lang)), note: rows.length ? undefined : 'This customer has no orders on this account.' },
    };
  },
};

const myOrderSchema = z.object({ orderNumber: z.string().trim().toUpperCase().regex(/^CEL-\d{4,12}$/, 'Order numbers look like CEL-100123') });
const myOrder: SupportTool<z.infer<typeof myOrderSchema>> = {
  name: 'get_my_order',
  description: 'Status, items, delivery/tracking and return eligibility of one of the signed-in customer\'s own orders.',
  parameters: { type: 'object', properties: { orderNumber: { type: 'string', description: 'e.g. CEL-100123' } }, required: ['orderNumber'] },
  schema: myOrderSchema,
  signedIn: true,
  async run(a, ctx) {
    // Ownership is part of the query: another customer's order is simply "not found".
    const o = await Order.findOne({ orderNumber: a.orderNumber, customer: ctx.customerId }).select(ORDER_FIELDS).lean<OrderLean>();
    if (!o) throw new SupportToolError(`No order ${a.orderNumber} on this customer's account.`);
    const r = await returnOptions(o as never);
    const returns = { eligible: Boolean((r as { eligible?: boolean }).eligible), windowDays: r.windowDays };
    const url = `/${ctx.lang}/account/orders/${o.orderNumber}`;
    return { blocks: [orderBlock(o, ctx.lang, url, returns)], llm: { ...orderFacts(o, ctx.lang), returns: { ...returns, howTo: 'Returns are requested from the order page (link shown).' }, changes: 'Address or item changes cannot be made here — offer human support.' } };
  },
};

const trackSchema = z.object({
  orderNumber: z.string().trim().toUpperCase().regex(/^CEL-\d{4,12}$/, 'Order numbers look like CEL-100123'),
  email: z.string().trim().toLowerCase().max(200).optional(),
  phone: z.string().trim().max(20).optional(),
});
const trackOrder: SupportTool<z.infer<typeof trackSchema>> = {
  name: 'track_order',
  description: 'Order status for a visitor who is not signed in: requires the order number AND the email or phone number used for that order. Shows status, items and tracking only (no address or contact details).',
  parameters: { type: 'object', properties: { orderNumber: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' } }, required: ['orderNumber'] },
  schema: trackSchema,
  guestOnly: true,
  async run(a, ctx) {
    if (ctx.verifyFailures >= MAX_VERIFY_FAILURES) throw new SupportToolError('Too many unsuccessful order checks in this conversation. The customer can sign in, use the order page link from their confirmation email, or ask for human support.');
    const ipKey = ctx.ip || 'unknown';
    if (((await verifyFailuresByIp.get(ipKey))?.totalHits ?? 0) >= MAX_VERIFY_FAILURES_PER_IP) {
      securityEvent('support.verify_limited', null, { ip: ipKey });
      throw new SupportToolError('Too many unsuccessful order checks. The customer can sign in, use the order page link from their confirmation email, or ask for human support.');
    }
    if (!a.email && !a.phone) throw new SupportToolError('Ask the customer for the email address or phone number used for the order.');
    const o = await Order.findOne({ orderNumber: a.orderNumber }).select(ORDER_FIELDS).lean<OrderLean & { contact?: { email?: string; phone?: string } }>();
    const ok = Boolean(o && ((a.email && o.contact?.email && a.email === String(o.contact.email).toLowerCase()) || (a.phone && o.contact?.phone && normalizeSaudiPhone(a.phone) === normalizeSaudiPhone(o.contact.phone))));
    if (!o || !ok) {
      await ctx.onVerifyFailure();
      await verifyFailuresByIp.increment(ipKey);
      // Same answer whether the order does not exist or the contact does not match (no enumeration).
      throw new SupportToolError('The order number and email/phone do not match our records. Ask the customer to check them.');
    }
    return { blocks: [orderBlock(o, ctx.lang, `/${ctx.lang}/track?order=${o.orderNumber}`)], llm: orderFacts(o, ctx.lang) };
  },
};

// ---- Human support -------------------------------------------------------------------------------

const humanSchema = z.object({ reason: z.string().trim().max(300).default('') });
const requestHuman: SupportTool<z.infer<typeof humanSchema>> = {
  name: 'request_human_support',
  description: 'Use when the customer asks for a person, or the request needs staff (address change, cancellation, refund dispute, damaged item, anything you cannot answer from data). Shows the configured contact options and a form to open a support ticket.',
  parameters: { type: 'object', properties: { reason: { type: 'string', description: 'Short summary of what the customer needs' } } },
  schema: humanSchema,
  async run(a, ctx) {
    const s = await getSettings();
    const b = s?.business;
    const wa = b?.whatsappNumber && ctx.support.channels.whatsapp ? `https://wa.me/${String(b.whatsappNumber).replace(/\D/g, '')}` : null;
    const email = b?.email && ctx.support.channels.email ? b.email : null;
    const tickets = ctx.support.channels.tickets;
    await ctx.onEscalate();
    const hours = L(ctx.support.hours as Loc, ctx.lang);
    return {
      blocks: [{ type: 'escalation', whatsapp: wa, email, tickets, hours, reason: a.reason }],
      llm: {
        available: Boolean(wa || email || tickets),
        options: [wa ? 'WhatsApp chat (button shown)' : null, email ? `email ${email}` : null, tickets ? 'support request form (shown below; staff reply by email/phone and on the ticket page)' : null].filter(Boolean),
        supportHours: hours || null,
        note: wa || email || tickets ? 'Tell the customer the options are shown below.' : 'No human support channel is configured right now — say so honestly.',
      },
    };
  },
};

// ---- Registry -----------------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const SUPPORT_TOOLS: SupportTool<any>[] = [searchProducts, getProduct, compareProducts, listCats, storeInfo, searchFaq, myOrders, myOrder, trackOrder, requestHuman];

/** Tools available to this visitor: order tools follow the verified session, never the chat. */
export function supportToolsFor(ctx: Pick<SupportContext, 'customerId'>) {
  return SUPPORT_TOOLS.filter((t) => (t.signedIn ? Boolean(ctx.customerId) : t.guestOnly ? !ctx.customerId : true));
}
export const supportToolSpecs = (ctx: Pick<SupportContext, 'customerId'>): ToolSpec[] => supportToolsFor(ctx).map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
