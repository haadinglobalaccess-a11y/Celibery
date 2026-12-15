/**
 * AI Store Manager tools — the ONLY way the model reaches store data or changes anything.
 *
 * Rules every tool follows:
 *  - arguments are validated with zod (model output is untrusted input);
 *  - the staff member's permissions are checked on the server for every call (the list offered to
 *    the model is already filtered, and execution checks again);
 *  - figures come from the existing services (admin/analytics.service.ts is the single definition
 *    of revenue, refunds, AOV…), never from model arithmetic;
 *  - `llm` is what the provider sees: minimal and without customer contact details (names, emails,
 *    phones, addresses, notes are never sent); `blocks` are the charts/tables shown in the admin,
 *    which may include customer names only when the staff member holds customers:read;
 *  - write tools never execute during the conversation: `propose` validates and describes the
 *    change, the staff member confirms it on a card, and only then `execute` runs (again with a
 *    permission check, existing business rules and an audit-log entry).
 */
import type { Id } from '../../lib/id';
import { z } from 'zod';
import type { Request } from 'express';
import { audit } from '../../lib/audit';
import { escapeRegex } from '../../lib/http';
import { toHalalas } from '../../lib/money';
import type { Permission } from '../../lib/permissions';
import { Discount, Order, Product, User, getSettings } from '../../models';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../../models/Order';
import { analytics, PAID } from '../admin/analytics.service';
import { discountInput } from '../admin/admin.schemas';
import { adjustStock, updateProduct } from '../admin/products.service';
import { transitionOrder } from '../orders/order.service';
import { syncBundleStock } from '../catalog/bundles';
import { triggerRestock } from '../restock/restock.service';
import { PERIODS, pctChange, previousPeriod, resolvePeriod, type ResolvedPeriod } from './periods';
import type { JsonSchema, ToolSpec } from './providers';

// ---- Report blocks rendered by the admin (client/src/admin/ai) ----------------------------------

export type Fmt = 'sar' | 'int' | 'pct' | 'text' | 'date' | 'status';
export type Block =
  | { type: 'kpis'; title?: string; items: { label: string; value: number; format: Fmt; delta?: number | null; note?: string }[] }
  | { type: 'line'; title: string; format: Fmt; series: { label: string; points: { x: string; y: number }[] }[] }
  | { type: 'bar'; title: string; format: Fmt; items: { label: string; value: number }[] }
  | { type: 'table'; title: string; columns: { key: string; label: string; format?: Fmt }[]; rows: Record<string, unknown>[]; link?: string }
  | { type: 'alert'; tone: 'info' | 'warn' | 'danger' | 'success'; title: string; items: string[] };

export type ToolContext = { userId: string; perms: Set<Permission>; lang: 'ar' | 'en'; req: Request };
export type ToolResult = { llm: unknown; blocks: Block[] };
export type Risk = 'read' | 'write' | 'high';

type BaseTool<A> = {
  name: string;
  description: string;
  parameters: JsonSchema;
  schema: z.ZodType<A>;
  /** Every listed permission is required … */
  allOf?: Permission[];
  /** … and at least one of these. */
  anyOf?: Permission[];
};
export type ReadTool<A> = BaseTool<A> & { risk: 'read'; run: (args: A, ctx: ToolContext) => Promise<ToolResult> };
export type WriteTool<A> = BaseTool<A> & {
  risk: 'write' | 'high';
  /** Validates against live data and describes the change; returns the arguments to store (ids resolved). */
  propose: (args: A, ctx: ToolContext) => Promise<{ summary: string; args: Record<string, unknown>; risk?: 'write' | 'high' }>;
  /** Runs a confirmed proposal (arguments as stored by `propose`). */
  execute: (args: Record<string, unknown>, ctx: ToolContext) => Promise<{ message: string; blocks?: Block[] }>;
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTool = ReadTool<any> | WriteTool<any>;

export class ToolError extends Error {}

export const allowed = (t: AnyTool, perms: Set<Permission>) => (t.allOf ?? []).every((p) => perms.has(p)) && (!t.anyOf?.length || t.anyOf.some((p) => perms.has(p)));

// ---- Helpers -----------------------------------------------------------------------------------

const toSar = (halalas: number | undefined | null) => Math.round(Number(halalas ?? 0)) / 100;
type Loc = { ar?: string | null; en?: string | null } | null | undefined;
const nm = (l: Loc, lang: 'ar' | 'en') => (lang === 'ar' ? l?.ar || l?.en : l?.en || l?.ar) || '';

const periodSchema = z.object({
  period: z.enum(PERIODS).default('this_month'),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const periodProps: Record<string, JsonSchema> = {
  period: { type: 'string', enum: [...PERIODS], description: 'Reporting period in Riyadh calendar days. this_month/this_year are month/year to date. Use custom with from/to for other ranges.' },
  from: { type: 'string', description: 'First day YYYY-MM-DD (only with period=custom)' },
  to: { type: 'string', description: 'Last day YYYY-MM-DD (only with period=custom)' },
};
function period(a: { period: (typeof PERIODS)[number]; from?: string; to?: string }): ResolvedPeriod {
  try {
    return resolvePeriod(a.period, { from: a.from, to: a.to });
  } catch (e) {
    throw new ToolError((e as Error).message);
  }
}
const periodLabel = (r: ResolvedPeriod) => (r.fromDay === r.toDay ? r.fromDay : `${r.fromDay} → ${r.toDay}`);

/** Finds one product by SKU, slug, id or (unique) name. Ambiguous names list the candidates. */
async function findProduct(ref: string) {
  const v = ref.trim();
  if (!v) throw new ToolError('Which product? Give its SKU, model or name.');
  const fields = 'sku slug name price stock status isBundle bundleItems category model';
  const exact = await Product.findOne({ $or: [{ sku: v.toUpperCase() }, { slug: v.toLowerCase() }, { model: v }, ...(/^[a-f0-9]{24}$/i.test(v) ? [{ _id: v }] : [])] })
    .select(fields)
    .lean();
  if (exact) return exact;
  const rx = new RegExp(escapeRegex(v), 'i');
  const found = await Product.find({ $or: [{ 'name.en': rx }, { 'name.ar': rx }, { model: rx }] }).select(fields).limit(6).lean();
  if (found.length === 1) return found[0];
  if (!found.length) throw new ToolError(`No product matches "${v}".`);
  throw new ToolError(`"${v}" matches several products: ${found.map((p) => `${p.sku} (${p.name?.en || p.name?.ar})`).join('; ')}. Ask which one (by SKU).`);
}

// ---- Read tools ---------------------------------------------------------------------------------

async function salesFigures(r: ResolvedPeriod) {
  return analytics(r.from, r.to);
}

const salesReport: ReadTool<z.infer<typeof periodSchema> & { compare: boolean }> = {
  name: 'get_sales_report',
  risk: 'read',
  description:
    'Sales performance for a period from the store\'s own analytics: net revenue, collected, paid orders, average order value, refunds, discounts, VAT, delivery, units, daily trend, payment methods, top products, categories, order statuses, new vs returning customers, pending payments, and the change against the previous comparable period. Use for any question about sales, revenue, income or orders over time.',
  parameters: { type: 'object', properties: { ...periodProps, compare: { type: 'boolean', description: 'Also compute the previous comparable period (default true)' } } },
  schema: periodSchema.extend({ compare: z.boolean().default(true) }),
  anyOf: ['reports:read', 'orders:read'],
  async run(a, ctx) {
    const r = period(a);
    const prevR = a.compare ? previousPeriod(r) : null;
    const [cur, prev] = await Promise.all([salesFigures(r), prevR ? salesFigures(prevR) : Promise.resolve(null)]);
    const s = cur.summary;
    const p = prev?.summary;
    const d = (k: keyof typeof s) => (p ? pctChange(Number(s[k]), Number(p[k])) : null);
    const blocks: Block[] = [
      {
        type: 'kpis',
        title: `Sales ${periodLabel(r)}${prevR ? ` · vs ${periodLabel(prevR)}` : ''}`,
        items: [
          { label: 'Net revenue', value: s.net, format: 'sar', delta: d('net') },
          { label: 'Paid orders', value: s.paidOrders, format: 'int', delta: d('paidOrders') },
          { label: 'Average order value', value: s.aov, format: 'sar', delta: d('aov') },
          { label: 'Collected', value: s.collected, format: 'sar', delta: d('collected') },
          { label: 'Refunds', value: s.refunds, format: 'sar', delta: d('refunds') },
          { label: 'Discounts given', value: s.discounts, format: 'sar', delta: d('discounts') },
          { label: 'Units sold', value: s.units, format: 'int', delta: d('units') },
          { label: 'Pending payments', value: s.pendingAmount, format: 'sar', note: `${s.pendingOrders} orders` },
        ],
      },
    ];
    if (cur.daily.length > 1) {
      blocks.push({
        type: 'line',
        title: 'Daily revenue (collected)',
        format: 'sar',
        series: [
          { label: periodLabel(r), points: cur.daily.map((x) => ({ x: x.date, y: x.revenue })) },
          ...(prev && prev.daily.length ? [{ label: periodLabel(prevR!), points: prev.daily.map((x) => ({ x: x.date, y: x.revenue })) }] : []),
        ],
      });
    }
    if (cur.topProducts.length) blocks.push({ type: 'bar', title: 'Best-selling products (revenue)', format: 'sar', items: cur.topProducts.slice(0, 8).map((x: { name: Loc; sku: string; revenue: number }) => ({ label: nm(x.name, ctx.lang) || x.sku, value: x.revenue })) });
    if (cur.byCategory.length) blocks.push({ type: 'bar', title: 'Revenue by category', format: 'sar', items: cur.byCategory.map((x: { _id: string; name: Loc; revenue: number }) => ({ label: nm(x.name, ctx.lang) || x._id, value: x.revenue })) });
    const statuses = Object.entries(cur.byStatus);
    if (statuses.length) blocks.push({ type: 'bar', title: 'Orders by status (placed in period)', format: 'int', items: statuses.map(([k, v]) => ({ label: k, value: Number(v) })) });
    if (cur.byPaymentMethod.length) blocks.push({ type: 'bar', title: 'Revenue by payment method', format: 'sar', items: cur.byPaymentMethod.map((x: { _id: string; revenue: number }) => ({ label: x._id, value: x.revenue })) });

    const money = (o: typeof s) => ({
      netRevenueSar: toSar(o.net),
      collectedSar: toSar(o.collected),
      grossMerchandiseSar: toSar(o.gross),
      discountsSar: toSar(o.discounts),
      refundsSar: toSar(o.refunds),
      vatIncludedSar: toSar(o.vat),
      deliveryFeesSar: toSar(o.delivery),
      averageOrderValueSar: toSar(o.aov),
      paidOrders: o.paidOrders,
      ordersPlaced: o.placed,
      unitsSold: o.units,
      cancelledOrders: o.cancelled,
      refundedOrders: o.refundedOrders,
      pendingPaymentOrders: o.pendingOrders,
      pendingPaymentSar: toSar(o.pendingAmount),
    });
    return {
      blocks,
      llm: {
        period: { from: r.fromDay, to: r.toDay, days: r.days, timezone: 'Asia/Riyadh', currency: 'SAR' },
        definitions: 'Paid = money received (online captured or cash collected). Net revenue = collected − refunds. Collected includes VAT and delivery.',
        current: money(s),
        previous: p && prevR ? { from: prevR.fromDay, to: prevR.toDay, ...money(p) } : null,
        changePct: p ? { netRevenue: d('net'), paidOrders: d('paidOrders'), averageOrderValue: d('aov'), refunds: d('refunds') } : null,
        ordersByStatus: cur.byStatus,
        paymentMethods: cur.byPaymentMethod.map((x: { _id: string; orders: number; revenue: number }) => ({ method: x._id, orders: x.orders, revenueSar: toSar(x.revenue) })),
        topProducts: cur.topProducts.slice(0, 10).map((x: { sku: string; name: Loc; units: number; revenue: number }) => ({ sku: x.sku, name: nm(x.name, ctx.lang), units: x.units, revenueSar: toSar(x.revenue) })),
        categories: cur.byCategory.map((x: { _id: string; name: Loc; units: number; revenue: number }) => ({ category: nm(x.name, ctx.lang) || x._id, units: x.units, revenueSar: toSar(x.revenue) })),
        customers: { newCustomers: cur.customers.new, returningCustomers: cur.customers.returning },
        dailyRevenueSar: cur.daily.length <= 62 ? cur.daily.map((x) => ({ date: x.date, paidOrders: x.orders, revenueSar: toSar(x.revenue) })) : 'too many days to list; see chart',
        notTracked: ['page views', 'conversion rate', 'add-to-cart rate', 'product cost / profit margin'],
      },
    };
  },
};

const compareSchema = z.object({ a: periodSchema, b: periodSchema });
const comparePeriods: ReadTool<z.infer<typeof compareSchema>> = {
  name: 'compare_periods',
  risk: 'read',
  description: 'Compares sales figures of two specific periods side by side (e.g. this month vs last month, November vs October). Use when the admin names both periods.',
  parameters: {
    type: 'object',
    properties: {
      a: { type: 'object', description: 'First (usually the more recent) period', properties: periodProps },
      b: { type: 'object', description: 'Second period to compare with', properties: periodProps },
    },
    required: ['a', 'b'],
  },
  schema: compareSchema,
  anyOf: ['reports:read', 'orders:read'],
  async run(a) {
    const ra = period(a.a);
    const rb = period(a.b);
    const [x, y] = await Promise.all([salesFigures(ra), salesFigures(rb)]);
    const keys = [
      ['net', 'Net revenue', 'sar'],
      ['paidOrders', 'Paid orders', 'int'],
      ['aov', 'Average order value', 'sar'],
      ['refunds', 'Refunds', 'sar'],
      ['discounts', 'Discounts', 'sar'],
      ['units', 'Units sold', 'int'],
    ] as const;
    const blocks: Block[] = [
      { type: 'kpis', title: `${periodLabel(ra)} vs ${periodLabel(rb)}`, items: keys.map(([k, label, format]) => ({ label, value: Number(x.summary[k]), format, delta: pctChange(Number(x.summary[k]), Number(y.summary[k])), note: `before: ${format === 'sar' ? toSar(Number(y.summary[k])).toFixed(2) + ' SAR' : y.summary[k]}` })) },
      {
        type: 'line',
        title: 'Daily revenue, day by day',
        format: 'sar',
        series: [
          { label: periodLabel(ra), points: x.daily.map((d, i) => ({ x: `Day ${i + 1}`, y: d.revenue })) },
          { label: periodLabel(rb), points: y.daily.map((d, i) => ({ x: `Day ${i + 1}`, y: d.revenue })) },
        ],
      },
    ];
    const pick = (s: typeof x.summary) => ({ netRevenueSar: toSar(s.net), paidOrders: s.paidOrders, averageOrderValueSar: toSar(s.aov), refundsSar: toSar(s.refunds), discountsSar: toSar(s.discounts), unitsSold: s.units, ordersPlaced: s.placed });
    return {
      blocks,
      llm: {
        a: { from: ra.fromDay, to: ra.toDay, days: ra.days, ...pick(x.summary) },
        b: { from: rb.fromDay, to: rb.toDay, days: rb.days, ...pick(y.summary) },
        changePctAvsB: Object.fromEntries(keys.map(([k]) => [k, pctChange(Number(x.summary[k]), Number(y.summary[k]))])),
        note: ra.days !== rb.days ? `The periods have different lengths (${ra.days} vs ${rb.days} days).` : undefined,
      },
    };
  },
};

const listOrdersSchema = periodSchema.partial({ period: true }).extend({
  status: z.enum(ORDER_STATUSES).optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  notShipped: z.boolean().optional(),
  limit: z.number().int().min(1).max(25).default(15),
});
const listOrders: ReadTool<z.infer<typeof listOrdersSchema>> = {
  name: 'list_orders',
  risk: 'read',
  description: 'Lists orders (newest first) with number, date, status, payment status and total. Filters: status, paymentStatus, notShipped (paid/confirmed orders not shipped yet), period. Customer contact details are not available to you.',
  parameters: {
    type: 'object',
    properties: {
      status: { type: 'string', enum: [...ORDER_STATUSES] },
      paymentStatus: { type: 'string', enum: [...PAYMENT_STATUSES] },
      notShipped: { type: 'boolean', description: 'Only orders that are confirmed or processing (waiting to be shipped)' },
      ...periodProps,
      limit: { type: 'integer', description: '1–25, default 15' },
    },
  },
  schema: listOrdersSchema,
  allOf: ['orders:read'],
  async run(a, ctx) {
    const filter: Record<string, unknown> = {};
    if (a.status) filter.status = a.status;
    if (a.paymentStatus) filter.paymentStatus = a.paymentStatus;
    if (a.notShipped) filter.status = { $in: ['confirmed', 'processing'] };
    let r: ResolvedPeriod | null = null;
    if (a.period) {
      r = period({ period: a.period, from: a.from, to: a.to });
      filter.createdAt = { $gte: r.from, $lte: r.to };
    }
    const [rows, total] = await Promise.all([
      Order.find(filter).select('orderNumber createdAt status paymentStatus paymentMethod total contact.name shippingAddress.city items.quantity').sort({ createdAt: -1 }).limit(a.limit).lean(),
      Order.countDocuments(filter),
    ]);
    const showNames = ctx.perms.has('customers:read');
    return {
      blocks: [
        {
          type: 'table',
          title: `Orders (${rows.length} of ${total})`,
          link: '/admin/orders',
          columns: [
            { key: 'orderNumber', label: 'Order' },
            { key: 'date', label: 'Date', format: 'date' },
            ...(showNames ? [{ key: 'customer', label: 'Customer' }] : []),
            { key: 'city', label: 'City' },
            { key: 'status', label: 'Status', format: 'status' as const },
            { key: 'payment', label: 'Payment', format: 'status' as const },
            { key: 'total', label: 'Total', format: 'sar' as const },
          ],
          rows: rows.map((o) => ({ orderNumber: o.orderNumber, date: (o as unknown as { createdAt: Date }).createdAt, customer: showNames ? o.contact?.name : undefined, city: o.shippingAddress?.city, status: o.status, payment: o.paymentStatus, total: o.total })),
        },
      ],
      llm: {
        totalMatching: total,
        shown: rows.length,
        period: r ? { from: r.fromDay, to: r.toDay } : 'all time',
        orders: rows.map((o) => ({
          orderNumber: o.orderNumber,
          date: (o as unknown as { createdAt: Date }).createdAt,
          status: o.status,
          paymentStatus: o.paymentStatus,
          paymentMethod: o.paymentMethod,
          totalSar: toSar(o.total),
          items: (o.items ?? []).reduce((n, i) => n + (i.quantity ?? 0), 0),
          city: o.shippingAddress?.city,
        })),
      },
    };
  },
};

const getOrderSchema = z.object({ orderNumber: z.string().trim().toUpperCase().regex(/^CEL-\d{4,12}$/, 'Order numbers look like CEL-100123') });
const getOrder: ReadTool<z.infer<typeof getOrderSchema>> = {
  name: 'get_order',
  risk: 'read',
  description: 'Details of one order by its number (e.g. CEL-100123): items, amounts, status, payment, delivery and status history. Customer contact details are not available to you.',
  parameters: { type: 'object', properties: { orderNumber: { type: 'string', description: 'Order number, e.g. CEL-100123' } }, required: ['orderNumber'] },
  schema: getOrderSchema,
  allOf: ['orders:read'],
  async run(a, ctx) {
    const o = await Order.findOne({ orderNumber: a.orderNumber }).lean();
    if (!o) throw new ToolError(`Order ${a.orderNumber} was not found.`);
    const showNames = ctx.perms.has('customers:read');
    return {
      blocks: [
        {
          type: 'kpis',
          title: `Order ${o.orderNumber}${showNames && o.contact?.name ? ` · ${o.contact.name}` : ''}`,
          items: [
            { label: 'Total', value: o.total, format: 'sar' },
            { label: 'Items', value: o.items.reduce((n, i) => n + i.quantity, 0), format: 'int' },
            { label: 'Refunded', value: o.refundedAmount ?? 0, format: 'sar' },
          ],
        },
        {
          type: 'table',
          title: `Status: ${o.status} · payment: ${o.paymentStatus} (${o.paymentMethod})`,
          link: `/admin/orders/${o._id}`,
          columns: [
            { key: 'sku', label: 'SKU' },
            { key: 'name', label: 'Product' },
            { key: 'qty', label: 'Qty', format: 'int' },
            { key: 'total', label: 'Line total', format: 'sar' },
          ],
          rows: o.items.map((i) => ({ sku: i.sku, name: nm(i.name, ctx.lang), qty: i.quantity, total: i.lineTotal })),
        },
      ],
      llm: {
        orderNumber: o.orderNumber,
        placedAt: (o as unknown as { createdAt: Date }).createdAt,
        status: o.status,
        paymentStatus: o.paymentStatus,
        paymentMethod: o.paymentMethod,
        city: o.shippingAddress?.city,
        items: o.items.map((i) => ({ sku: i.sku, name: nm(i.name, ctx.lang), quantity: i.quantity, unitPriceSar: toSar(i.unitPrice), lineTotalSar: toSar(i.lineTotal) })),
        subtotalSar: toSar(o.subtotal),
        discountSar: toSar(o.discountTotal),
        deliverySar: toSar(o.deliveryFee),
        totalSar: toSar(o.total),
        refundedSar: toSar(o.refundedAmount ?? 0),
        delivery: { courier: o.delivery?.courier, trackingNumber: o.delivery?.trackingNumber, shippedAt: o.delivery?.shippedAt, deliveredAt: o.delivery?.deliveredAt },
        history: (o.history ?? []).map((h) => ({ status: h.status, at: h.at, note: h.visibleToCustomer ? h.note : undefined })),
        allowedNextStatuses: 'see update_order_status; the server enforces valid transitions',
      },
    };
  },
};

const productSearchSchema = z.object({
  query: z.string().trim().max(80).optional(),
  status: z.enum(['active', 'draft', 'archived']).optional(),
  stock: z.enum(['any', 'low', 'out']).default('any'),
  sort: z.enum(['name', 'price_asc', 'price_desc', 'stock_asc', 'newest']).default('name'),
  limit: z.number().int().min(1).max(30).default(15),
});
const searchProducts: ReadTool<z.infer<typeof productSearchSchema>> = {
  name: 'search_products',
  risk: 'read',
  description: 'Finds products by name, SKU or model and lists price, stock and status. Filters: status, stock (low = at or below the low-stock threshold, out = zero).',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Part of the name, SKU or model' },
      status: { type: 'string', enum: ['active', 'draft', 'archived'] },
      stock: { type: 'string', enum: ['any', 'low', 'out'] },
      sort: { type: 'string', enum: ['name', 'price_asc', 'price_desc', 'stock_asc', 'newest'] },
      limit: { type: 'integer', description: '1–30, default 15' },
    },
  },
  schema: productSearchSchema,
  allOf: ['products:read'],
  async run(a, ctx) {
    const s = await getSettings();
    const low = s?.commerce?.lowStockThreshold ?? 5;
    const filter: Record<string, unknown> = {};
    if (a.query) {
      const rx = new RegExp(escapeRegex(a.query), 'i');
      filter.$or = [{ 'name.en': rx }, { 'name.ar': rx }, { sku: rx }, { model: rx }];
    }
    if (a.status) filter.status = a.status;
    if (a.stock === 'out') filter.stock = 0;
    if (a.stock === 'low') filter.$expr = { $lte: ['$stock', { $ifNull: ['$lowStockThreshold', low] }] };
    const sort: Record<string, 1 | -1> = a.sort === 'price_asc' ? { price: 1 } : a.sort === 'price_desc' ? { price: -1 } : a.sort === 'stock_asc' ? { stock: 1 } : a.sort === 'newest' ? { createdAt: -1 } : { 'name.en': 1 };
    const [rows, total] = await Promise.all([Product.find(filter).select('sku name price stock status isBundle').sort(sort).limit(a.limit).lean(), Product.countDocuments(filter)]);
    return {
      blocks: [
        {
          type: 'table',
          title: `Products (${rows.length} of ${total})`,
          link: '/admin/products',
          columns: [
            { key: 'sku', label: 'SKU' },
            { key: 'name', label: 'Product' },
            { key: 'price', label: 'Price', format: 'sar' },
            { key: 'stock', label: 'Stock', format: 'int' },
            { key: 'status', label: 'Status', format: 'status' },
          ],
          rows: rows.map((p) => ({ sku: p.sku, name: nm(p.name, ctx.lang), price: p.price, stock: p.stock, status: p.status })),
        },
      ],
      llm: { totalMatching: total, products: rows.map((p) => ({ sku: p.sku, name: nm(p.name, ctx.lang), priceSar: toSar(p.price), stock: p.stock, status: p.status, bundle: Boolean(p.isBundle) })) },
    };
  },
};

const empty = z.object({}).passthrough().transform(() => ({}));
const inventoryReport: ReadTool<Record<string, never>> = {
  name: 'inventory_report',
  risk: 'read',
  description: 'Inventory health: product counts by status, products out of stock and at/below their low-stock threshold, and recent stock movements.',
  parameters: { type: 'object', properties: {} },
  schema: empty as unknown as z.ZodType<Record<string, never>>,
  allOf: ['inventory:read'],
  async run(_a, ctx) {
    const s = await getSettings();
    const low = s?.commerce?.lowStockThreshold ?? 5;
    const lowExpr = { $expr: { $lte: ['$stock', { $ifNull: ['$lowStockThreshold', low] }] } };
    const [byStatus, out, lows, units] = await Promise.all([
      Product.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      Product.find({ status: 'active', stock: 0, isBundle: { $ne: true } }).select('sku name stock').limit(30).lean(),
      Product.find({ status: 'active', stock: { $gt: 0 }, isBundle: { $ne: true }, ...lowExpr }).select('sku name stock lowStockThreshold').sort({ stock: 1 }).limit(30).lean(),
      Product.aggregate<{ _id: null; units: number }>([{ $match: { status: 'active', isBundle: { $ne: true } } }, { $group: { _id: null, units: { $sum: '$stock' } } }]),
    ]);
    const counts = Object.fromEntries(byStatus.map((x) => [x._id, x.n]));
    const blocks: Block[] = [
      {
        type: 'kpis',
        title: 'Inventory',
        items: [
          { label: 'Active products', value: counts.active ?? 0, format: 'int' },
          { label: 'Out of stock', value: out.length, format: 'int' },
          { label: 'Low stock', value: lows.length, format: 'int', note: `threshold ${low}` },
          { label: 'Units in stock', value: units[0]?.units ?? 0, format: 'int' },
        ],
      },
    ];
    if (out.length || lows.length) {
      blocks.push({
        type: 'table',
        title: 'Needs restocking',
        link: '/admin/inventory?lowStock=1',
        columns: [
          { key: 'sku', label: 'SKU' },
          { key: 'name', label: 'Product' },
          { key: 'stock', label: 'Stock', format: 'int' },
        ],
        rows: [...out, ...lows].map((p) => ({ sku: p.sku, name: nm(p.name, ctx.lang), stock: p.stock })),
      });
    }
    return {
      blocks,
      llm: {
        productsByStatus: counts,
        unitsInStockActive: units[0]?.units ?? 0,
        lowStockThreshold: low,
        outOfStock: out.map((p) => ({ sku: p.sku, name: nm(p.name, ctx.lang) })),
        lowStock: lows.map((p) => ({ sku: p.sku, name: nm(p.name, ctx.lang), stock: p.stock })),
        stockValuation: 'not available (no product cost data is stored)',
      },
    };
  },
};

const topStockSchema = periodSchema.extend({ period: z.enum(PERIODS).default('last_30_days'), limit: z.number().int().min(1).max(20).default(10) });
const topProductsStock: ReadTool<z.infer<typeof topStockSchema>> = {
  name: 'top_products_with_stock',
  risk: 'read',
  description: 'Best-selling products of a period joined with their current stock, average daily sales and estimated days of stock left — use to find which top sellers need restocking.',
  parameters: { type: 'object', properties: { ...periodProps, limit: { type: 'integer', description: '1–20, default 10' } } },
  schema: topStockSchema,
  allOf: ['inventory:read'],
  anyOf: ['reports:read', 'orders:read'],
  async run(a, ctx) {
    const r = period(a);
    const top = await Order.aggregate<{ _id: Id; sku: string; name: Loc; units: number; revenue: number }>([
      { $match: { createdAt: { $gte: r.from, $lte: r.to }, paymentStatus: { $in: [...PAID] } } },
      { $unwind: '$items' },
      { $group: { _id: '$items.product', sku: { $first: '$items.sku' }, name: { $first: '$items.name' }, units: { $sum: '$items.quantity' }, revenue: { $sum: { $subtract: ['$items.lineTotal', { $ifNull: ['$items.discount', 0] }] } } } },
      { $sort: { units: -1 } },
      { $limit: a.limit },
    ]);
    const stock = new Map((await Product.find({ _id: { $in: top.map((t) => t._id) } }).select('stock status').lean()).map((p) => [String(p._id), p]));
    const rows = top.map((t) => {
      const p = stock.get(String(t._id));
      const perDay = t.units / r.days;
      const daysLeft = p && perDay > 0 ? Math.floor(p.stock / perDay) : null;
      return { sku: t.sku, name: nm(t.name, ctx.lang), units: t.units, revenue: t.revenue, stock: p?.stock ?? null, status: p?.status ?? 'deleted', perDay: Math.round(perDay * 100) / 100, daysLeft };
    });
    const urgent = rows.filter((x) => x.stock !== null && (x.stock === 0 || (x.daysLeft !== null && x.daysLeft < 14)));
    const blocks: Block[] = [
      {
        type: 'table',
        title: `Top sellers ${periodLabel(r)} and their stock`,
        link: '/admin/inventory',
        columns: [
          { key: 'sku', label: 'SKU' },
          { key: 'name', label: 'Product' },
          { key: 'units', label: 'Sold', format: 'int' },
          { key: 'revenue', label: 'Revenue', format: 'sar' },
          { key: 'stock', label: 'Stock', format: 'int' },
          { key: 'daysLeft', label: 'Days of stock (est.)', format: 'int' },
        ],
        rows,
      },
    ];
    if (urgent.length) blocks.push({ type: 'alert', tone: 'warn', title: 'Restock soon (estimate from the period\'s sales pace)', items: urgent.map((x) => `${x.sku} ${x.name}: ${x.stock} left${x.daysLeft !== null ? `, about ${x.daysLeft} days at ${x.perDay}/day` : ''}`) });
    return {
      blocks,
      llm: {
        period: { from: r.fromDay, to: r.toDay, days: r.days },
        method: 'daysOfStock = current stock ÷ (units sold in period ÷ days in period). It is an ESTIMATE that assumes the same sales pace.',
        products: rows.map((x) => ({ ...x, revenueSar: toSar(x.revenue), revenue: undefined })),
      },
    };
  },
};

const customerInsights: ReadTool<z.infer<typeof periodSchema>> = {
  name: 'customer_insights',
  risk: 'read',
  description: 'Customer analytics for a period: registered customers, new vs returning buyers, repeat purchase rate, top customers by spend (anonymised for you), and top delivery cities.',
  parameters: { type: 'object', properties: periodProps },
  schema: periodSchema,
  anyOf: ['customers:read', 'reports:read'],
  async run(a, ctx) {
    const r = period(a);
    const paid = { createdAt: { $gte: r.from, $lte: r.to }, paymentStatus: { $in: [...PAID] } };
    const who = { $ifNull: [{ $toString: '$customer' }, { $toLower: '$contact.email' }] };
    const [registered, newAccounts, buyers, cities, fig] = await Promise.all([
      User.countDocuments({ type: 'customer' }),
      User.countDocuments({ type: 'customer', createdAt: { $gte: r.from, $lte: r.to } }),
      Order.aggregate<{ _id: string; orders: number; spent: number; name: string }>([{ $match: paid }, { $group: { _id: who, orders: { $sum: 1 }, spent: { $sum: '$total' }, name: { $first: '$contact.name' } } }, { $sort: { spent: -1 } }]),
      Order.aggregate<{ _id: string; orders: number; revenue: number }>([{ $match: paid }, { $group: { _id: '$shippingAddress.city', orders: { $sum: 1 }, revenue: { $sum: '$total' } } }, { $sort: { orders: -1 } }, { $limit: 10 }]),
      salesFigures(r),
    ]);
    const repeat = buyers.filter((b) => b.orders >= 2).length;
    const showNames = ctx.perms.has('customers:read');
    const blocks: Block[] = [
      {
        type: 'kpis',
        title: `Customers ${periodLabel(r)}`,
        items: [
          { label: 'Buying customers', value: buyers.length, format: 'int' },
          { label: 'New buyers', value: fig.customers.new, format: 'int' },
          { label: 'Returning buyers', value: fig.customers.returning, format: 'int' },
          { label: 'Repeat purchase rate', value: buyers.length ? Math.round((repeat / buyers.length) * 1000) / 10 : 0, format: 'pct', note: '2+ paid orders in the period' },
          { label: 'Registered accounts', value: registered, format: 'int', note: `${newAccounts} new in period` },
        ],
      },
    ];
    if (cities.length) blocks.push({ type: 'bar', title: 'Orders by delivery city', format: 'int', items: cities.map((c) => ({ label: c._id || '—', value: c.orders })) });
    if (buyers.length)
      blocks.push({
        type: 'table',
        title: 'Top customers by spend',
        columns: [{ key: 'who', label: 'Customer' }, { key: 'orders', label: 'Orders', format: 'int' }, { key: 'spent', label: 'Spent', format: 'sar' }],
        rows: buyers.slice(0, 10).map((b, i) => ({ who: showNames ? b.name || `Customer ${i + 1}` : `Customer ${i + 1}`, orders: b.orders, spent: b.spent })),
      });
    return {
      blocks,
      llm: {
        period: { from: r.fromDay, to: r.toDay },
        registeredCustomerAccounts: registered,
        newAccountsInPeriod: newAccounts,
        buyingCustomers: buyers.length,
        newBuyers: fig.customers.new,
        returningBuyers: fig.customers.returning,
        repeatPurchaseRatePct: buyers.length ? Math.round((repeat / buyers.length) * 1000) / 10 : null,
        topCustomers: buyers.slice(0, 10).map((b, i) => ({ customer: `Customer ${i + 1}`, orders: b.orders, spentSar: toSar(b.spent) })),
        averageSpendPerBuyerSar: buyers.length ? toSar(buyers.reduce((s, b) => s + b.spent, 0) / buyers.length) : null,
        topCities: cities.map((c) => ({ city: c._id, orders: c.orders, revenueSar: toSar(c.revenue) })),
        lifetimeValue: 'only what this store has recorded; no customer acquisition cost data',
      },
    };
  },
};

const offersReport: ReadTool<z.infer<typeof periodSchema>> = {
  name: 'offers_report',
  risk: 'read',
  description: 'Discount codes and automatic offers: active, scheduled and expired codes with usage, plus the period\'s promotion and bundle performance (orders, discount given, revenue).',
  parameters: { type: 'object', properties: periodProps },
  schema: periodSchema,
  allOf: ['discounts:read'],
  async run(a, ctx) {
    const r = period(a);
    const now = new Date();
    const [codes, fig] = await Promise.all([Discount.find().select('code type value active automatic startsAt endsAt usageLimit usedCount title').sort({ updatedAt: -1 }).limit(60).lean(), salesFigures(r)]);
    const state = (d: (typeof codes)[number]) => (!d.active ? 'inactive' : d.endsAt && d.endsAt < now ? 'expired' : d.startsAt && d.startsAt > now ? 'scheduled' : d.usageLimit != null && d.usedCount >= d.usageLimit ? 'used up' : 'active');
    const blocks: Block[] = [
      {
        type: 'table',
        title: 'Discount codes and offers',
        link: '/admin/discounts',
        columns: [
          { key: 'code', label: 'Code' },
          { key: 'kind', label: 'Value' },
          { key: 'state', label: 'State', format: 'status' },
          { key: 'used', label: 'Used', format: 'int' },
        ],
        rows: codes.map((d) => ({ code: d.code, kind: d.type === 'percent' ? `${d.value}%` : `${toSar(d.value)} SAR`, state: state(d), used: d.usedCount })),
      },
    ];
    if (fig.promotions.length) blocks.push({ type: 'bar', title: `Orders using an offer ${periodLabel(r)}`, format: 'int', items: fig.promotions.map((p: { code: string; orders: number }) => ({ label: p.code, value: p.orders })) });
    return {
      blocks,
      llm: {
        codes: codes.map((d) => ({ code: d.code, type: d.type, value: d.type === 'percent' ? `${d.value}%` : `${toSar(d.value)} SAR`, automatic: d.automatic, state: state(d), used: d.usedCount, limit: d.usageLimit ?? null, ends: d.endsAt ?? null })),
        promotionsInPeriod: fig.promotions.map((p: { code: string; orders: number; discount: number; collected: number; automatic: boolean }) => ({ code: p.code, automatic: p.automatic, orders: p.orders, discountGivenSar: toSar(p.discount), collectedSar: toSar(p.collected) })),
        bundlesInPeriod: fig.bundles.map((b: { sku: string; name: Loc; units: number; revenue: number }) => ({ sku: b.sku, name: nm(b.name, ctx.lang), units: b.units, revenueSar: toSar(b.revenue) })),
        period: { from: r.fromDay, to: r.toDay },
      },
    };
  },
};

const storeHealth: ReadTool<Record<string, never>> = {
  name: 'store_health',
  risk: 'read',
  description: 'Overall store health: month-to-date vs the same days last month, open orders waiting for action, payments needing review, refunds, and stock risks. Use for "how is my store doing" questions.',
  parameters: { type: 'object', properties: {} },
  schema: empty as unknown as z.ZodType<Record<string, never>>,
  anyOf: ['reports:read', 'orders:read'],
  async run() {
    const r = resolvePeriod('this_month');
    const pr = previousPeriod(r);
    const s = await getSettings();
    const low = s?.commerce?.lowStockThreshold ?? 5;
    const [cur, prev, open, review, out, lowN] = await Promise.all([
      salesFigures(r),
      salesFigures(pr),
      Order.countDocuments({ status: { $in: ['pending', 'confirmed', 'processing'] } }),
      Order.countDocuments({ 'history.status': 'payment_review', status: { $nin: ['cancelled', 'returned'] } }),
      Product.countDocuments({ status: 'active', stock: 0, isBundle: { $ne: true } }),
      Product.countDocuments({ status: 'active', stock: { $gt: 0 }, isBundle: { $ne: true }, $expr: { $lte: ['$stock', { $ifNull: ['$lowStockThreshold', low] }] } }),
    ]);
    const c = cur.summary;
    const p = prev.summary;
    const refundRate = c.collected ? Math.round((c.refunds / c.collected) * 1000) / 10 : 0;
    const alerts: string[] = [];
    if (open) alerts.push(`${open} orders are pending, confirmed or processing`);
    if (review) alerts.push(`${review} orders are flagged for payment review`);
    if (out) alerts.push(`${out} active products are out of stock`);
    if (lowN) alerts.push(`${lowN} active products are at or below the low-stock threshold`);
    return {
      blocks: [
        {
          type: 'kpis',
          title: `Month to date (${periodLabel(r)}) vs ${periodLabel(pr)}`,
          items: [
            { label: 'Net revenue', value: c.net, format: 'sar', delta: pctChange(c.net, p.net) },
            { label: 'Paid orders', value: c.paidOrders, format: 'int', delta: pctChange(c.paidOrders, p.paidOrders) },
            { label: 'Average order value', value: c.aov, format: 'sar', delta: pctChange(c.aov, p.aov) },
            { label: 'Refund rate', value: refundRate, format: 'pct' },
          ],
        },
        ...(alerts.length ? [{ type: 'alert' as const, tone: 'warn' as const, title: 'Needs attention', items: alerts }] : [{ type: 'alert' as const, tone: 'success' as const, title: 'Nothing urgent', items: ['No open alerts in orders, payments or stock'] }]),
      ],
      llm: {
        monthToDate: { from: r.fromDay, to: r.toDay, netRevenueSar: toSar(c.net), paidOrders: c.paidOrders, aovSar: toSar(c.aov), refundsSar: toSar(c.refunds), refundRatePct: refundRate },
        sameDaysLastMonth: { from: pr.fromDay, to: pr.toDay, netRevenueSar: toSar(p.net), paidOrders: p.paidOrders, aovSar: toSar(p.aov), refundsSar: toSar(p.refunds) },
        changePct: { netRevenue: pctChange(c.net, p.net), paidOrders: pctChange(c.paidOrders, p.paidOrders), aov: pctChange(c.aov, p.aov) },
        openOrdersNeedingAction: open,
        paymentReviewFlags: review,
        outOfStockActive: out,
        lowStockActive: lowN,
        topCategoriesMtd: cur.byCategory.slice(0, 5).map((x: { _id: string; revenue: number }) => ({ category: x._id, revenueSar: toSar(x.revenue) })),
      },
    };
  },
};

// ---- Write tools (proposal → confirmation → execution) -------------------------------------------

const viaAi = ' · via AI Store Manager';

const priceSchema = z.object({ product: z.string().trim().min(1).max(120), priceSar: z.number().positive().max(1_000_000) });
const updatePrice: WriteTool<z.infer<typeof priceSchema>> = {
  name: 'update_product_price',
  risk: 'write',
  description: 'Proposes a new selling price (SAR, VAT included) for one product. The admin must confirm it before anything changes.',
  parameters: { type: 'object', properties: { product: { type: 'string', description: 'SKU, model, slug or exact name' }, priceSar: { type: 'number', description: 'New price in SAR' } }, required: ['product', 'priceSar'] },
  schema: priceSchema,
  allOf: ['products:write'],
  async propose(a) {
    const p = await findProduct(a.product);
    if (toHalalas(a.priceSar) === p.price) throw new ToolError(`${p.sku} already costs ${a.priceSar.toFixed(2)} SAR.`);
    return { summary: `Change the price of ${p.sku} "${p.name?.en || p.name?.ar}" from ${toSar(p.price).toFixed(2)} SAR to ${a.priceSar.toFixed(2)} SAR`, args: { productId: String(p._id), sku: p.sku, priceSar: a.priceSar } };
  },
  async execute(a, ctx) {
    const p = await updateProduct(String(a.productId), { price: Number(a.priceSar) });
    triggerRestock(await syncBundleStock([String(a.productId)]));
    await audit(ctx.req, 'update', 'product', a.productId, `${p.sku} price → ${Number(a.priceSar).toFixed(2)} SAR${viaAi}`);
    return { message: `Price of ${p.sku} is now ${toSar(p.price).toFixed(2)} SAR.` };
  },
};

const statusSchema = z.object({ product: z.string().trim().min(1).max(120), status: z.enum(['active', 'draft', 'archived']) });
const updateStatus: WriteTool<z.infer<typeof statusSchema>> = {
  name: 'update_product_status',
  risk: 'write',
  description: 'Proposes activating (visible in the shop), moving to draft (hidden) or archiving one product. Archiving is treated as high risk. The admin must confirm.',
  parameters: { type: 'object', properties: { product: { type: 'string', description: 'SKU, model, slug or exact name' }, status: { type: 'string', enum: ['active', 'draft', 'archived'] } }, required: ['product', 'status'] },
  schema: statusSchema,
  allOf: ['products:write'],
  async propose(a) {
    const p = await findProduct(a.product);
    if (p.status === a.status) throw new ToolError(`${p.sku} is already ${a.status}.`);
    const words = { active: 'Activate (show in the shop)', draft: 'Move to draft (hide from the shop)', archived: 'Archive (hide and retire)' };
    return { summary: `${words[a.status]}: ${p.sku} "${p.name?.en || p.name?.ar}" (currently ${p.status})`, args: { productId: String(p._id), sku: p.sku, status: a.status }, risk: a.status === 'archived' ? 'high' : 'write' };
  },
  async execute(a, ctx) {
    const p = await updateProduct(String(a.productId), { status: String(a.status) });
    triggerRestock(await syncBundleStock([String(a.productId)]));
    await audit(ctx.req, 'update', 'product', a.productId, `${p.sku} status → ${String(a.status)}${viaAi}`);
    return { message: `${p.sku} is now ${String(a.status)}.` };
  },
};

const stockSchema = z.object({ product: z.string().trim().min(1).max(120), stock: z.number().int().min(0).max(1_000_000), reason: z.string().trim().max(200).optional() });
const setStock: WriteTool<z.infer<typeof stockSchema>> = {
  name: 'set_product_stock',
  risk: 'write',
  description: 'Proposes setting the stock count of one product (recorded in the inventory ledger). Bundles have no own stock. The admin must confirm.',
  parameters: { type: 'object', properties: { product: { type: 'string', description: 'SKU, model, slug or exact name' }, stock: { type: 'integer', description: 'New stock count' }, reason: { type: 'string', description: 'Why (e.g. stock count, new delivery)' } }, required: ['product', 'stock'] },
  schema: stockSchema,
  allOf: ['inventory:write'],
  async propose(a) {
    const p = await findProduct(a.product);
    if (p.isBundle && p.bundleItems?.length) throw new ToolError(`${p.sku} is a bundle — its availability follows the products it contains.`);
    if (p.stock === a.stock) throw new ToolError(`${p.sku} already has ${a.stock} in stock.`);
    return { summary: `Set stock of ${p.sku} "${p.name?.en || p.name?.ar}" from ${p.stock} to ${a.stock}`, args: { productId: String(p._id), sku: p.sku, stock: a.stock, reason: a.reason || 'Set via AI Store Manager' } };
  },
  async execute(a, ctx) {
    const r = await adjustStock(String(a.productId), { mode: 'set', value: Number(a.stock), reason: String(a.reason).slice(0, 300), type: 'adjustment' }, ctx.userId);
    const back = await syncBundleStock([String(a.productId)]);
    triggerRestock([...(r.stock > 0 ? [String(a.productId)] : []), ...back]);
    await audit(ctx.req, 'stock_adjust', 'product', a.productId, `${String(a.sku)} ${r.delta > 0 ? '+' : ''}${r.delta} → ${r.stock} (${String(a.reason)})${viaAi}`);
    return { message: `Stock of ${String(a.sku)} is now ${r.stock}.` };
  },
};

const discountSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,40}$/),
  type: z.enum(['percent', 'fixed']),
  value: z.number().positive(),
  minOrderSar: z.number().min(0).optional(),
  maxDiscountSar: z.number().positive().optional(),
  startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  usageLimit: z.number().int().min(1).optional(),
  perCustomerLimit: z.number().int().min(1).optional(),
});
const createDiscount: WriteTool<z.infer<typeof discountSchema>> = {
  name: 'create_discount_code',
  risk: 'write',
  description: 'Proposes a new discount code for the whole store (percent 1–100 or fixed SAR amount), optionally with minimum order, maximum discount, start/end dates and usage limits. The admin must confirm.',
  parameters: {
    type: 'object',
    properties: {
      code: { type: 'string', description: '3–40 letters, numbers, - or _' },
      type: { type: 'string', enum: ['percent', 'fixed'] },
      value: { type: 'number', description: 'Percent (1–100) or SAR amount' },
      minOrderSar: { type: 'number' },
      maxDiscountSar: { type: 'number', description: 'Cap for percent codes, SAR' },
      startsAt: { type: 'string', description: 'YYYY-MM-DD' },
      endsAt: { type: 'string', description: 'YYYY-MM-DD (last valid day)' },
      usageLimit: { type: 'integer' },
      perCustomerLimit: { type: 'integer' },
    },
    required: ['code', 'type', 'value'],
  },
  schema: discountSchema,
  allOf: ['discounts:write'],
  async propose(a) {
    if (await Discount.exists({ code: a.code })) throw new ToolError(`A code ${a.code} already exists.`);
    const body = {
      code: a.code,
      type: a.type,
      value: a.value,
      minOrderTotal: a.minOrderSar ?? 0,
      maxDiscount: a.maxDiscountSar ?? null,
      startsAt: a.startsAt ? new Date(`${a.startsAt}T00:00:00+03:00`) : null,
      endsAt: a.endsAt ? new Date(`${a.endsAt}T23:59:59+03:00`) : null,
      usageLimit: a.usageLimit ?? null,
      perCustomerLimit: a.perCustomerLimit ?? null,
      active: true,
    };
    const parsed = discountInput.safeParse(body);
    if (!parsed.success) throw new ToolError(parsed.error.issues.map((i) => i.message).join('; '));
    const what = a.type === 'percent' ? `${a.value}% off` : `${a.value.toFixed(2)} SAR off`;
    const extra = [a.minOrderSar ? `min. order ${a.minOrderSar} SAR` : '', a.maxDiscountSar ? `max ${a.maxDiscountSar} SAR` : '', a.startsAt ? `from ${a.startsAt}` : '', a.endsAt ? `until ${a.endsAt}` : '', a.usageLimit ? `${a.usageLimit} uses` : '', a.perCustomerLimit ? `${a.perCustomerLimit} per customer` : ''].filter(Boolean).join(', ');
    return { summary: `Create discount code ${a.code}: ${what}${extra ? ` (${extra})` : ''}, active immediately`, args: { body: JSON.parse(JSON.stringify(parsed.data)) } };
  },
  async execute(a, ctx) {
    const b = discountInput.parse(a.body as Record<string, unknown>);
    const doc = await Discount.create({ ...b, value: b.type === 'fixed' ? toHalalas(b.value) : b.value, maxDiscount: b.maxDiscount == null ? null : toHalalas(b.maxDiscount), minOrderTotal: toHalalas(b.minOrderTotal ?? 0) });
    await audit(ctx.req, 'create', 'discount', doc._id, `${doc.code}${viaAi}`);
    return { message: `Discount code ${doc.code} was created and is active.` };
  },
};

const discountActiveSchema = z.object({ code: z.string().trim().toUpperCase().max(40), active: z.boolean() });
const setDiscountActive: WriteTool<z.infer<typeof discountActiveSchema>> = {
  name: 'set_discount_active',
  risk: 'write',
  description: 'Proposes switching an existing discount code or automatic offer on or off. The admin must confirm.',
  parameters: { type: 'object', properties: { code: { type: 'string' }, active: { type: 'boolean' } }, required: ['code', 'active'] },
  schema: discountActiveSchema,
  allOf: ['discounts:write'],
  async propose(a) {
    const d = await Discount.findOne({ code: a.code }).select('code active').lean();
    if (!d) throw new ToolError(`No discount code ${a.code}.`);
    if (d.active === a.active) throw new ToolError(`${a.code} is already ${a.active ? 'active' : 'inactive'}.`);
    return { summary: `${a.active ? 'Activate' : 'Deactivate'} discount code ${a.code}`, args: { id: String(d._id), code: a.code, active: a.active } };
  },
  async execute(a, ctx) {
    await Discount.updateOne({ _id: String(a.id) }, { $set: { active: Boolean(a.active) } });
    await audit(ctx.req, 'update', 'discount', a.id, `${String(a.code)} active → ${String(a.active)}${viaAi}`);
    return { message: `${String(a.code)} is now ${a.active ? 'active' : 'inactive'}.` };
  },
};

const orderStatusSchema = z.object({
  orderNumber: z.string().trim().toUpperCase().regex(/^CEL-\d{4,12}$/),
  status: z.enum(['confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned']),
  note: z.string().trim().max(300).optional(),
  trackingNumber: z.string().trim().max(60).optional(),
  notifyCustomer: z.boolean().default(true),
});
const updateOrderStatus: WriteTool<z.infer<typeof orderStatusSchema>> = {
  name: 'update_order_status',
  risk: 'write',
  description:
    'Proposes moving one order to a new status (confirmed, processing, shipped with optional tracking number, delivered, cancelled, returned). The server only allows valid transitions and requires payment before confirming/shipping. Cancelling or returning is high risk (stock and customer notification). The admin must confirm. Refunds are NOT possible here — they are done on the order page.',
  parameters: {
    type: 'object',
    properties: {
      orderNumber: { type: 'string' },
      status: { type: 'string', enum: ['confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned'] },
      note: { type: 'string' },
      trackingNumber: { type: 'string' },
      notifyCustomer: { type: 'boolean', description: 'Send the customer the status email/WhatsApp (default true)' },
    },
    required: ['orderNumber', 'status'],
  },
  schema: orderStatusSchema,
  allOf: ['orders:write'],
  async propose(a) {
    const o = await Order.findOne({ orderNumber: a.orderNumber }).select('status paymentStatus total').lean();
    if (!o) throw new ToolError(`Order ${a.orderNumber} was not found.`);
    const { ORDER_TRANSITIONS } = await import('../../models/Order');
    if (!ORDER_TRANSITIONS[o.status as keyof typeof ORDER_TRANSITIONS].includes(a.status)) throw new ToolError(`Order ${a.orderNumber} is ${o.status}; it cannot move to ${a.status}.`);
    const high = a.status === 'cancelled' || a.status === 'returned';
    return {
      summary: `Order ${a.orderNumber}: ${o.status} → ${a.status}${a.trackingNumber ? ` (tracking ${a.trackingNumber})` : ''}${a.notifyCustomer ? ', customer notified' : ', customer NOT notified'}`,
      args: { orderId: String(o._id), orderNumber: a.orderNumber, status: a.status, note: a.note ?? '', trackingNumber: a.trackingNumber, notifyCustomer: a.notifyCustomer },
      risk: high ? 'high' : 'write',
    };
  },
  async execute(a, ctx) {
    const saved = await transitionOrder(String(a.orderId), a.status as never, { by: ctx.userId, note: String(a.note ?? ''), notify: Boolean(a.notifyCustomer), trackingNumber: a.trackingNumber ? String(a.trackingNumber) : undefined });
    await audit(ctx.req, 'status', 'order', a.orderId, `${saved.orderNumber} → ${String(a.status)}${viaAi}`);
    return { message: `Order ${saved.orderNumber} is now ${saved.status}.` };
  },
};

// ---- Registry ------------------------------------------------------------------------------------

export const TOOLS: AnyTool[] = [salesReport, comparePeriods, storeHealth, listOrders, getOrder, searchProducts, inventoryReport, topProductsStock, customerInsights, offersReport, updatePrice, updateStatus, setStock, createDiscount, setDiscountActive, updateOrderStatus];
export const toolByName = (name: string) => TOOLS.find((t) => t.name === name);
export const toolSpecs = (perms: Set<Permission>): ToolSpec[] => TOOLS.filter((t) => allowed(t, perms)).map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
