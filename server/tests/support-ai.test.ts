/**
 * Storefront Customer Support assistant (modules/support-ai): guest and signed-in chats against real
 * catalogue and order data, strict separation from the admin assistant, guest order verification,
 * customer data isolation, tickets and admin handling. Provider HTTP calls are mocked.
 */
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiConfig, Product } from '../src/models';
import { SUPPORT_TOOLS } from '../src/modules/support-ai/support.tools';
import { TOOLS as ADMIN_TOOLS } from '../src/modules/ai/tools';
import { address, client, contact, createCustomer, createStaff, uid, useDatabase } from './helpers';
import { providerApi } from './ai-mocks';

useDatabase();

const GEMINI_KEY = 'AIza' + 'S'.repeat(35);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const text = (t: string) => json({ candidates: [{ content: { role: 'model', parts: [{ text: t }] } }] });
const call = (name: string, args: Record<string, unknown>) => json({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name, args } }] } }] });
type Captured = { url: string; body: Record<string, unknown> | null };

afterEach(() => vi.unstubAllGlobals());

function stubFetch(handler: (url: string, body: Record<string, unknown> | null) => Response) {
  const calls: Captured[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ url: String(url), body });
      return handler(String(url), body);
    }),
  );
  return calls;
}
/** Scripted provider: answers each generateContent call with the next response. */
function script(...responses: (() => Response)[]) {
  let n = 0;
  return stubFetch(() => (responses[Math.min(n++, responses.length - 1)] ?? (() => text('ok')))());
}
const offered = (c: Captured) => ((c.body!.tools as { functionDeclarations: { name: string }[] }[] | undefined)?.[0]?.functionDeclarations ?? []).map((d) => d.name);
const support = (c = client()) => ({ chat: (body: Record<string, unknown>) => c.post('/api/support-ai/chat').send({ lang: 'en', ...body }), c });

let superAdmin: Awaited<ReturnType<typeof createStaff>>;
const settings = (over: Record<string, unknown> = {}) => ({
  enabled: true,
  guestAccess: true,
  welcome: { ar: 'مرحبا', en: 'Hello' },
  hours: { ar: '', en: 'Sun–Thu 9:00–17:00' },
  languages: ['ar', 'en'],
  channels: { whatsapp: true, email: true, tickets: true },
  dailyLimitPerConversation: 60,
  perMinute: 30,
  ...over,
});

beforeAll(async () => {
  superAdmin = await createStaff('admin');
  stubFetch((url) => providerApi(url, url.includes(':generateContent') ? 'POST' : 'GET') ?? json({}, 404));
  expect((await superAdmin.put('/api/admin/integrations/gemini/live/credentials').send({ values: { apiKey: GEMINI_KEY } })).status).toBe(200);
  expect((await superAdmin.post('/api/admin/integrations/gemini/live/verify')).body.data.check.ok).toBe(true);
  expect((await superAdmin.post('/api/admin/integrations/gemini/activate').send({ enabled: true, mode: 'live' })).status).toBe(200);
  vi.unstubAllGlobals();
});

describe('switching on', () => {
  it('is off by default, then enabled by staff with settings:write and announced in public settings', async () => {
    expect((await support().chat({ message: 'hi' })).body.error.code).toBe('SUPPORT_AI_DISABLED');
    expect((await client().get('/api/settings/public')).body.data.supportChat.enabled).toBe(false);
    const editor = await createStaff('content_editor'); // no settings:write
    expect((await editor.put('/api/admin/support/settings').send(settings())).status).toBe(403);
    expect((await superAdmin.put('/api/admin/support/settings').send(settings())).status).toBe(200);
    const pub = (await client().get('/api/settings/public')).body.data.supportChat;
    expect(pub).toMatchObject({ enabled: true, guestAccess: true, welcome: { en: 'Hello' }, channels: { tickets: true } });
  });
});

describe('strict separation from the admin assistant', () => {
  it('the registries share no tool, and the support chat cannot run an admin tool', async () => {
    const names = new Set(SUPPORT_TOOLS.map((t) => t.name));
    for (const t of ADMIN_TOOLS) expect(names.has(t.name)).toBe(false);
    const calls = script(() => call('get_sales_report', { period: 'this_month' }), () => text('I cannot share that.'));
    const r = await support().chat({ message: 'How much revenue did the store make?' });
    expect(r.status).toBe(200);
    const tools = offered(calls[0]);
    expect(tools).toContain('find_products');
    for (const t of ADMIN_TOOLS) expect(tools).not.toContain(t.name);
    expect(JSON.stringify(calls[1].body)).toContain('not available in customer support');
  });

  it('customers cannot reach the admin assistant or admin support APIs', async () => {
    const { c } = await createCustomer();
    expect((await c.get('/api/admin/ai/status')).status).toBe(403);
    expect((await c.post('/api/admin/ai/chat').send({ message: 'sales?' })).status).toBe(403);
    expect((await c.get('/api/admin/support/tickets')).status).toBe(403);
    expect((await client().get('/api/admin/support/tickets')).status).toBe(401);
  });
});

describe('provider failure', () => {
  it('visitors get a generic busy message — no provider name, quota or key details', async () => {
    stubFetch(() => json({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota, please check your plan and billing details.' } }, 429));
    const r = await support().chat({ message: 'What is your return policy?' });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('AI_PROVIDER_UNAVAILABLE');
    expect(JSON.stringify(r.body)).not.toMatch(/gemini|quota|billing|key/i);
  });
});

describe('reply time budget (AB-07)', () => {
  it('a provider is not called once the reply budget is used up', async () => {
    const calls = stubFetch(() => text('late'));
    const { callProvider } = await import('../src/modules/ai/engine');
    await expect(callProvider(['gemini'], { system: 's', messages: [{ role: 'user', text: 'hi' }], tools: [] }, { assistant: 'support', deadline: Date.now() + 1000 })).rejects.toMatchObject({ code: 'AI_PROVIDER_UNAVAILABLE' });
    expect(calls.filter((c) => c.url.includes(':generateContent'))).toHaveLength(0);
  });
});

describe('guest shopping help', () => {
  it('recommends real products with real prices and availability, never stock counts', async () => {
    const p = (await Product.findOne({ status: 'active', stock: { $gt: 0 } }).lean())!;
    const word = String(p.name?.en ?? '').split(/\s+/).find((w) => w.length > 3) ?? p.sku;
    const calls = script(() => call('find_products', { query: word, limit: 3 }), () => text('Here are some options.'));
    const r = await support().chat({ message: `I need a ${word}` });
    expect(r.status).toBe(200);
    expect(r.body.data.token).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    const cards = r.body.data.message.blocks.find((b: { type: string }) => b.type === 'products').items;
    const card = cards.find((x: { slug: string }) => x.slug === p.slug);
    expect(card).toMatchObject({ price: p.price, available: true, url: `/en/p/${p.slug}` });
    expect(card).not.toHaveProperty('stock');
    const toProvider = JSON.stringify(calls[1].body);
    expect(toProvider).toContain(`"priceSar":${p.price / 100}`);
    expect(toProvider).not.toMatch(/"stock"\s*:/);
    expect(toProvider).not.toContain(`"${p.stock}"`);
    const tools = offered(calls[0]);
    expect(tools).toContain('track_order');
    expect(tools).not.toContain('my_orders');
  });
});

describe('orders', () => {
  let orderNumber = '';
  beforeAll(async () => {
    const p = (await Product.findOne({ sku: 'DEMO-AD-30W' }).lean())!;
    const r = await client().post('/api/checkout').send({ idempotencyKey: uid(), items: [{ productId: String(p._id), quantity: 1 }], contact: { ...contact, email: 'track-me@test.local' }, shippingAddress: address, paymentMethod: 'card' });
    expect(r.status).toBe(201);
    orderNumber = r.body.data.order.orderNumber;
  });

  it('a guest sees an order only with the matching email or phone, limited view, and attempts are capped', async () => {
    const calls = script(() => call('track_order', { orderNumber, email: 'someone-else@test.local' }), () => text('That does not match.'));
    const first = await support().chat({ message: `Where is ${orderNumber}?` });
    const token = first.body.data.token;
    expect(JSON.stringify(calls[1].body)).toContain('do not match our records');
    expect(first.body.data.message.blocks.some((b: { type: string }) => b.type === 'order')).toBe(false);

    const ok = script(() => call('track_order', { orderNumber, email: 'TRACK-ME@test.local' }), () => text('It is pending.'));
    const second = await support().chat({ token, message: 'my email is track-me@test.local' });
    const block = second.body.data.message.blocks.find((b: { type: string }) => b.type === 'order');
    expect(block).toMatchObject({ orderNumber, status: 'pending' });
    const toProvider = JSON.stringify(ok.map((c) => c.body));
    expect(toProvider).not.toContain(address.street);
    expect(toProvider).not.toContain(contact.phone);

    for (let i = 0; i < 5; i++) {
      script(() => call('track_order', { orderNumber, email: `wrong${i}@test.local` }), () => text('No.'));
      await support().chat({ token, message: 'try again' });
    }
    const capped = script(() => call('track_order', { orderNumber, email: 'track-me@test.local' }), () => text('Too many.'));
    await support().chat({ token, message: 'once more' });
    expect(JSON.stringify(capped[1].body)).toContain('Too many unsuccessful order checks');
  });

  it('failed order checks are also capped per IP, so starting new conversations does not reset the limit', async () => {
    await mongoose.connection.db!.collection('rate_limits').deleteMany({ _id: /^rl:support-verify:/ } as never);
    for (let i = 0; i < 10; i++) {
      script(() => call('track_order', { orderNumber, email: `fresh${i}@test.local` }), () => text('No.'));
      const r = await support().chat({ message: `Where is ${orderNumber}?` }); // no token: a new conversation each time
      expect(r.body.data.token).toBeTruthy();
    }
    const capped = script(() => call('track_order', { orderNumber, email: 'track-me@test.local' }), () => text('Too many.'));
    const r = await support().chat({ message: 'track my order' });
    expect(JSON.stringify(capped[1].body)).toContain('Too many unsuccessful order checks');
    expect(r.body.data.message.blocks.some((b: { type: string }) => b.type === 'order')).toBe(false);
    await mongoose.connection.db!.collection('rate_limits').deleteMany({ _id: /^rl:support-verify:/ } as never);
  });

  it('a signed-in customer sees only their own orders; another customer\'s order is "not found"', async () => {
    const a = await createCustomer(`a-${crypto.randomBytes(3).toString('hex')}@test.local`);
    const b = await createCustomer(`b-${crypto.randomBytes(3).toString('hex')}@test.local`);
    const p = (await Product.findOne({ sku: 'DEMO-AD-30W' }).lean())!;
    const placed = await a.c.post('/api/checkout').send({ idempotencyKey: uid(), items: [{ productId: String(p._id), quantity: 1 }], contact: { ...contact, email: a.email }, shippingAddress: address, paymentMethod: 'card' });
    const aOrder = placed.body.data.order.orderNumber;

    const mine = script(() => call('my_orders', {}), () => text('Here are your orders.'));
    const r = await support(a.c).chat({ message: 'show my orders' });
    expect(offered(mine[0])).toContain('my_orders');
    expect(offered(mine[0])).not.toContain('track_order');
    const list = r.body.data.message.blocks.find((x: { type: string }) => x.type === 'orders');
    expect(list.items.map((o: { orderNumber: string }) => o.orderNumber)).toEqual([aOrder]);

    const other = script(() => call('get_my_order', { orderNumber: aOrder }), () => text('Not found.'));
    const rb = await support(b.c).chat({ message: `where is ${aOrder}` });
    expect(rb.body.data.message.blocks.some((x: { type: string }) => x.type === 'order')).toBe(false);
    expect(JSON.stringify(other[1].body)).toContain(`No order ${aOrder} on this customer's account`);

    // B cannot continue A's conversation with A's token: B gets a fresh conversation.
    const aToken = r.body.data.token;
    const hijack = script(() => text('Hello.'));
    const rh = await support(b.c).chat({ token: aToken, message: 'continue' });
    expect(rh.body.data.token).not.toBe(aToken);
    expect(JSON.stringify(hijack[0].body)).not.toContain('show my orders');
  });
});

describe('human support', () => {
  it('a guest opens a ticket, follows it with its token, and staff reply (internal notes stay hidden)', async () => {
    script(() => call('request_human_support', { reason: 'damaged item' }), () => text('Options are below.'));
    const chat = await support().chat({ message: 'I want to speak to a human' });
    const esc = chat.body.data.message.blocks.find((b: { type: string }) => b.type === 'escalation');
    expect(esc).toMatchObject({ tickets: true });
    const t = await client().post('/api/support-ai/tickets').send({ token: chat.body.data.token, name: 'Guest', email: 'guest-help@test.local', message: 'My charger arrived damaged', lang: 'en' });
    expect(t.status).toBe(201);
    expect(t.body.data.reference).toMatch(/^SUP-\d+$/);
    const { reference, accessToken } = t.body.data;
    expect((await client().get(`/api/support-ai/tickets/${reference}?token=wrong-token-0000000000`)).status).toBe(404);
    const view = await client().get(`/api/support-ai/tickets/${reference}?token=${accessToken}`);
    expect(view.body.data).toMatchObject({ reference, status: 'open' });

    const staff = await createStaff('order_manager'); // customers:read + orders:write
    const list = await staff.get('/api/admin/support/tickets');
    const row = list.body.data.find((x: { reference: string }) => x.reference === reference);
    expect(row).toBeTruthy();
    const detail = await staff.get(`/api/admin/support/tickets/${row.id}`);
    expect(detail.body.data.transcript.some((m: { text: string }) => m.text === 'I want to speak to a human')).toBe(true);
    expect((await staff.post(`/api/admin/support/tickets/${row.id}/reply`).send({ text: 'Internal: check courier', visibleToCustomer: false })).status).toBe(200);
    expect((await staff.post(`/api/admin/support/tickets/${row.id}/reply`).send({ text: 'Sorry! We will replace it.', visibleToCustomer: true })).status).toBe(200);
    const after = await client().get(`/api/support-ai/tickets/${reference}?token=${accessToken}`);
    const replies = after.body.data.replies.map((r: { text: string }) => r.text);
    expect(replies).toContain('Sorry! We will replace it.');
    expect(replies).not.toContain('Internal: check courier');
    expect(after.body.data.status).toBe('pending');

    const editor = await createStaff('content_editor');
    expect((await editor.get('/api/admin/support/tickets')).status).toBe(403);
  });

  it('guest access can be turned off: guests are asked to sign in, customers still chat', async () => {
    await superAdmin.put('/api/admin/support/settings').send(settings({ guestAccess: false }));
    expect((await support().chat({ message: 'hi' })).status).toBe(401);
    const { c } = await createCustomer();
    script(() => text('Hello!'));
    expect((await support(c).chat({ message: 'hi' })).status).toBe(200);
    await superAdmin.put('/api/admin/support/settings').send(settings());
    const cfg = (await AiConfig.findOne({ key: 'ai' }).lean())!;
    expect(cfg.support?.guestAccess).toBe(true);
  });
});
