/**
 * AI Store Manager (modules/ai): providers, encrypted keys, analytics accuracy, tool permissions,
 * confirmation workflow, fallback and isolation. Provider HTTP calls are mocked (no real AI key in
 * tests); everything else — data, permissions, encryption, audit — runs for real.
 */
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { REAUTH_WINDOW_MINUTES } from '../src/middleware/auth';
import { AiConfig, AiPendingAction, AuditLog, IntegrationCredential, Order, Product, Session, User } from '../src/models';
import { analytics } from '../src/modules/admin/analytics.service';
import { AiProviderError, chat, scrubSecrets } from '../src/modules/ai/providers';
import { previousPeriod, resolvePeriod } from '../src/modules/ai/periods';
import { invalidateIntegrations } from '../src/integrations/credentials';
import { address, client, contact, createStaff, uid, useDatabase } from './helpers';
import { providerApi } from './ai-mocks';

useDatabase();

const GEMINI_KEY = 'AIza' + 'T'.repeat(35);
const OPENAI_KEY = 'sk-' + 'Q'.repeat(40);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
type Captured = { url: string; init: RequestInit; body: Record<string, unknown> | null };

afterEach(() => vi.unstubAllGlobals());

/** Stubs fetch: provider calls are answered by `handler`, everything else fails loudly. */
function stubFetch(handler: (url: string, body: Record<string, unknown> | null, init: RequestInit) => Response | Promise<Response>) {
  const calls: Captured[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ url: String(url), init, body });
      return handler(String(url), body, init);
    }),
  );
  return calls;
}

async function staffWithId(role: string) {
  const email = `${role}-${crypto.randomBytes(3).toString('hex')}@test.local`;
  const c = await createStaff(role, email);
  const u = (await User.findOne({ email }).lean())!;
  return { c, id: String(u._id) };
}

/** Saves, verifies and switches on a provider key through the real admin integration routes. */
async function configureProvider(admin: Awaited<ReturnType<typeof createStaff>>, provider: 'gemini' | 'openai', key: string) {
  stubFetch((url, _b, init) => providerApi(url, init.method) ?? json({}, 404));
  const saved = await admin.put(`/api/admin/integrations/${provider}/live/credentials`).send({ values: { apiKey: key } });
  expect(saved.status).toBe(200);
  expect(JSON.stringify(saved.body)).not.toContain(key); // never returned
  expect((await admin.post(`/api/admin/integrations/${provider}/live/verify`)).body.data.check.ok).toBe(true);
  expect((await admin.post(`/api/admin/integrations/${provider}/activate`).send({ enabled: true, mode: 'live' })).status).toBe(200);
  vi.unstubAllGlobals();
}

const geminiText = (text: string) => json({ candidates: [{ content: { role: 'model', parts: [{ text }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
const geminiCall = (name: string, args: Record<string, unknown>) => json({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name, args } }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });

let superAdmin: Awaited<ReturnType<typeof createStaff>>;
let paidOrderNumber = '';

beforeAll(async () => {
  superAdmin = await createStaff('admin');
  // One paid order with known contact details (they must never reach the provider).
  const p = (await Product.findOne({ sku: 'DEMO-AD-30W' }).lean())!;
  const r = await client().post('/api/checkout').send({ idempotencyKey: uid(), items: [{ productId: String(p._id), quantity: 2 }], contact, shippingAddress: address, paymentMethod: 'card' });
  expect(r.status).toBe(201);
  paidOrderNumber = r.body.data.order.orderNumber;
  await Order.updateOne({ orderNumber: paidOrderNumber }, { $set: { paymentStatus: 'cod_collected', status: 'delivered' } });
});

describe('provider adapters (mocked HTTP)', () => {
  it('Gemini: function declarations in its schema dialect, key in a header, function calls parsed', async () => {
    const calls = stubFetch(() => geminiCall('get_sales_report', { period: 'today' }));
    const r = await chat('gemini', { apiKey: GEMINI_KEY }, { system: 'sys', messages: [{ role: 'user', text: 'hi' }], tools: [{ name: 't', description: 'd', parameters: { type: 'object', properties: { a: { type: 'string', enum: ['x'] } } } }] });
    expect(calls[0].url).toContain(':generateContent');
    expect(calls[0].url).not.toContain(GEMINI_KEY);
    expect((calls[0].init.headers as Record<string, string>)['x-goog-api-key']).toBe(GEMINI_KEY);
    const decl = (calls[0].body!.tools as { functionDeclarations: { parameters: { type: string; properties: { a: { type: string } } } }[] }[])[0].functionDeclarations[0];
    expect(decl.parameters.type).toBe('OBJECT');
    expect(decl.parameters.properties.a.type).toBe('STRING');
    expect(r.toolCalls).toEqual([expect.objectContaining({ name: 'get_sales_report', args: { period: 'today' } })]);
  });

  it('OpenAI: tools and tool_calls with JSON arguments', async () => {
    const calls = stubFetch(() => json({ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'inventory_report', arguments: '{}' } }] } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }));
    const r = await chat('openai', { apiKey: OPENAI_KEY }, { system: 's', messages: [{ role: 'user', text: 'stock?' }], tools: [{ name: 'inventory_report', description: 'd', parameters: { type: 'object', properties: {} } }] });
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${OPENAI_KEY}`);
    expect((calls[0].body!.tools as { type: string }[])[0].type).toBe('function');
    expect(r.toolCalls).toEqual([{ id: 'c1', name: 'inventory_report', args: {} }]);
    expect(r.usage).toEqual({ input: 3, output: 2 });
  });

  it('classifies rejected keys and quota errors, and never puts the key in the message', async () => {
    stubFetch(() => json({ error: { message: `API key not valid. key=${GEMINI_KEY}`, status: 'INVALID_ARGUMENT' } }, 400));
    const e1 = await chat('gemini', { apiKey: GEMINI_KEY }, { system: '', messages: [], tools: [] }).catch((e) => e);
    expect(e1).toBeInstanceOf(AiProviderError);
    expect(e1.kind).toBe('auth');
    expect(e1.message).not.toContain(GEMINI_KEY);
    stubFetch(() => json({ error: { code: 'insufficient_quota' } }, 429));
    const e2 = await chat('openai', { apiKey: OPENAI_KEY }, { system: '', messages: [], tools: [] }).catch((e) => e);
    expect(e2.kind).toBe('quota');
    expect(scrubSecrets(`Bearer ${OPENAI_KEY} and ${GEMINI_KEY}`)).not.toMatch(/sk-Q{10}|AIzaT{10}/);
  });
});

describe('periods (Riyadh calendar days)', () => {
  const now = new Date('2026-11-29T21:30:00Z'); // 30 Nov 00:30 in Riyadh
  it('resolves named periods in Riyadh time and compares month-to-date like for like', () => {
    const tm = resolvePeriod('this_month', { now });
    expect([tm.fromDay, tm.toDay, tm.days]).toEqual(['2026-11-01', '2026-11-30', 30]);
    expect(resolvePeriod('today', { now }).fromDay).toBe('2026-11-30');
    expect(resolvePeriod('this_week', { now }).fromDay).toBe('2026-11-29'); // week starts Sunday
    const lm = resolvePeriod('last_month', { now });
    expect([lm.fromDay, lm.toDay]).toEqual(['2026-10-01', '2026-10-31']);
    const prev = previousPeriod(tm);
    expect([prev.fromDay, prev.toDay]).toEqual(['2026-10-01', '2026-10-30']);
    expect(() => resolvePeriod('custom', { from: '2026-02-01', to: '2026-01-01' })).toThrow();
  });
});

describe('AI keys and configuration', () => {
  it('stores provider keys encrypted, shows them masked, and only the Super Administrator manages them', async () => {
    await configureProvider(superAdmin, 'gemini', GEMINI_KEY);
    const doc = (await IntegrationCredential.findOne({ provider: 'gemini' }).select('+modes.live.secrets').lean())!;
    const stored = JSON.stringify(doc);
    expect(stored).not.toContain(GEMINI_KEY);
    const list = await superAdmin.get('/api/admin/integrations');
    expect(JSON.stringify(list.body)).not.toContain(GEMINI_KEY);
    const administrator = await createStaff('administrator'); // everything except payments:manage / staff:manage
    expect((await administrator.put('/api/admin/integrations/gemini/live/credentials').send({ values: { apiKey: GEMINI_KEY } })).status).toBe(403);
    expect((await administrator.put('/api/admin/ai/config').send({ enabled: true, primary: 'gemini', fallback: '', dailyLimitPerUser: 10 })).status).toBe(403);
  });

  it('refuses to switch the assistant on with a provider that is not ready', async () => {
    const r = await superAdmin.put('/api/admin/ai/config').send({ enabled: true, primary: 'openai', fallback: '', dailyLimitPerUser: 50 });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('PROVIDER_NOT_READY');
    const ok = await superAdmin.put('/api/admin/ai/config').send({ enabled: true, primary: 'gemini', fallback: '', dailyLimitPerUser: 50 });
    expect(ok.status).toBe(200);
    expect(ok.body.data.enabled).toBe(true);
  });
});

describe('chat with tools', () => {
  it('answers from the store\'s own analytics (same figures as the dashboard) and never sends customer contact details', async () => {
    let n = 0;
    const calls = stubFetch(() => (n++ === 0 ? geminiCall('get_sales_report', { period: 'this_month' }) : geminiText('Revenue is up this month.')));
    const r = await superAdmin.post('/api/admin/ai/chat').send({ message: 'How much did we sell this month?', lang: 'en' });
    expect(r.status).toBe(200);
    const msg = r.body.data.message;
    expect(msg.text).toBe('Revenue is up this month.');
    const tm = resolvePeriod('this_month');
    const expected = (await analytics(tm.from, tm.to)).summary;
    expect(expected.net).toBeGreaterThan(0);
    const kpis = msg.blocks.find((b: { type: string }) => b.type === 'kpis');
    expect(kpis.items.find((i: { label: string }) => i.label === 'Net revenue').value).toBe(expected.net);
    expect(kpis.items.find((i: { label: string }) => i.label === 'Paid orders').value).toBe(expected.paidOrders);
    // The tool result went back to the provider in SAR …
    const second = JSON.stringify(calls[1].body);
    expect(second).toContain(`"netRevenueSar":${expected.net / 100}`);
    // … and no request ever contained the customer's contact details.
    for (const c of calls) {
      const s = JSON.stringify(c.body);
      expect(s).not.toContain(contact.email);
      expect(s).not.toContain(contact.phone);
      expect(s).not.toContain(address.street);
    }
    // The conversation is stored for its owner only.
    const id = r.body.data.conversationId;
    expect((await superAdmin.get(`/api/admin/ai/conversations/${id}`)).body.data.messages).toHaveLength(2);
    const other = await createStaff('administrator');
    expect((await other.get(`/api/admin/ai/conversations/${id}`)).status).toBe(404);
    expect((await other.get('/api/admin/ai/conversations')).body.data).toHaveLength(0);
    // Read tools are audited.
    expect(await AuditLog.exists({ action: 'ai_read', entityId: 'get_sales_report' })).toBeTruthy();
  });

  it('follow-up questions carry the previous context to the provider', async () => {
    let n = 0;
    stubFetch(() => (n++ === 0 ? geminiCall('store_health', {}) : geminiText('Store is fine.')));
    const first = await superAdmin.post('/api/admin/ai/chat').send({ message: 'How is my store doing?', lang: 'en' });
    const calls = stubFetch(() => geminiText('Compared.'));
    await superAdmin.post('/api/admin/ai/chat').send({ conversationId: first.body.data.conversationId, message: 'compare it with last month', lang: 'en' });
    const contents = JSON.stringify(calls[0].body!.contents);
    expect(contents).toContain('How is my store doing?');
    expect(contents).toContain('store_health');
    expect(contents).toContain('compare it with last month');
  });

  it('only offers the tools a staff member may use, and refuses a forced call', async () => {
    const editor = await createStaff('content_editor'); // products:read, no products:write / orders / reports
    let n = 0;
    const calls = stubFetch(() => (n++ === 0 ? geminiCall('update_product_price', { product: 'DEMO-AD-30W', priceSar: 1 }) : geminiText('You cannot do that.')));
    const r = await editor.post('/api/admin/ai/chat').send({ message: 'set price to 1', lang: 'en' });
    expect(r.status).toBe(200);
    const offered = ((calls[0].body!.tools as { functionDeclarations: { name: string }[] }[])[0].functionDeclarations).map((d) => d.name);
    expect(offered).toContain('search_products');
    expect(offered).not.toContain('update_product_price');
    expect(offered).not.toContain('get_sales_report');
    expect(JSON.stringify(calls[1].body)).toContain('does not have permission');
    expect(await AiPendingAction.countDocuments({ tool: 'update_product_price' })).toBe(0);
    expect((await Product.findOne({ sku: 'DEMO-AD-30W' }).lean())!.price).not.toBe(100);
  });
});

describe('confirmed actions', () => {
  it('a proposed price change does nothing until its author confirms it, runs once, and is audited', async () => {
    const before = (await Product.findOne({ sku: 'DEMO-AD-30W' }).lean())!;
    let n = 0;
    stubFetch(() => (n++ === 0 ? geminiCall('update_product_price', { product: 'DEMO-AD-30W', priceSar: 123.45 }) : geminiText('Please confirm the change.')));
    const r = await superAdmin.post('/api/admin/ai/chat').send({ message: 'Change DEMO-AD-30W price to 123.45', lang: 'en' });
    const action = r.body.data.message.actions[0];
    expect(action).toMatchObject({ tool: 'update_product_price', status: 'pending', risk: 'write' });
    expect(action.summary).toContain('123.45 SAR');
    expect((await Product.findById(before._id).lean())!.price).toBe(before.price); // unchanged

    const other = await createStaff('admin');
    expect((await other.post(`/api/admin/ai/actions/${action.id}/confirm`)).status).toBe(404);

    const done = await superAdmin.post(`/api/admin/ai/actions/${action.id}/confirm`);
    expect(done.body.data.status).toBe('done');
    expect((await Product.findById(before._id).lean())!.price).toBe(12345);
    expect(await AuditLog.exists({ action: 'update', entity: 'product', summary: /via AI Store Manager/ })).toBeTruthy();
    // A second confirmation does not run it again.
    await Product.updateOne({ _id: before._id }, { $set: { price: before.price } });
    expect((await superAdmin.post(`/api/admin/ai/actions/${action.id}/confirm`)).body.data.status).toBe('done');
    expect((await Product.findById(before._id).lean())!.price).toBe(before.price);
  });

  it('cancelling an order is high risk: it needs a recent password confirmation', async () => {
    const { c, id } = await staffWithId('admin');
    const p = (await Product.findOne({ sku: 'DEMO-AD-30W' }).lean())!;
    const placed = await client().post('/api/checkout').send({ idempotencyKey: uid(), items: [{ productId: String(p._id), quantity: 1 }], contact: { ...contact, phone: '0559876543' }, shippingAddress: address, paymentMethod: 'card' });
    const orderNumber = placed.body.data.order.orderNumber;
    let n = 0;
    stubFetch(() => (n++ === 0 ? geminiCall('update_order_status', { orderNumber, status: 'cancelled' }) : geminiText('Confirm to cancel.')));
    const r = await c.post('/api/admin/ai/chat').send({ message: `cancel ${orderNumber}`, lang: 'en' });
    const action = r.body.data.message.actions[0];
    expect(action.risk).toBe('high');
    await Session.collection.updateMany({ user: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: new Date(Date.now() - (REAUTH_WINDOW_MINUTES + 5) * 60_000) }, $unset: { reauthAt: '' } });
    const blocked = await c.post(`/api/admin/ai/actions/${action.id}/confirm`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('REAUTH_REQUIRED');
    expect((await Order.findOne({ orderNumber }).lean())!.status).toBe('pending');
    expect((await c.post('/api/auth/reauth').send({ password: 'Passw0rd!x' })).status).toBe(200);
    expect((await c.post(`/api/admin/ai/actions/${action.id}/confirm`)).body.data.status).toBe('done');
    expect((await Order.findOne({ orderNumber }).lean())!.status).toBe('cancelled');
  });
});

describe('provider failures', () => {
  it('does not hide a rejected primary key behind the fallback unless the policy allows it, and records why', async () => {
    await configureProvider(superAdmin, 'openai', OPENAI_KEY);
    expect((await superAdmin.put('/api/admin/ai/config').send({ enabled: true, primary: 'gemini', fallback: 'openai', dailyLimitPerUser: 50 })).status).toBe(200);
    const rejected = (url: string) => (url.includes('generativelanguage') ? json({ error: { message: 'API key expired', status: 'UNAUTHENTICATED' } }, 401) : json({ choices: [{ message: { content: 'Answer from OpenAI' } }] }));
    // Default policy "outage": an invalid key is a configuration problem — reported, not silently switched.
    stubFetch(rejected);
    const blocked = await superAdmin.post('/api/admin/ai/chat').send({ message: 'hello', lang: 'en' });
    expect(blocked.status).toBe(503);
    expect(blocked.body.error.message).toContain('rejected the API key');
    expect(blocked.body.error.message).toContain('Fallback not used');
    const cfg = (await AiConfig.findOne({ key: 'ai' }).lean())!;
    expect((cfg.health as { gemini: { lastErrorKind: string } }).gemini.lastErrorKind).toBe('auth');
    // Policy "any_error": the fallback answers and the message records which provider served it.
    expect((await superAdmin.put('/api/admin/ai/config').send({ enabled: true, primary: 'gemini', fallback: 'openai', dailyLimitPerUser: 50, fallbackPolicy: 'any_error' })).status).toBe(200);
    stubFetch(rejected);
    const r = await superAdmin.post('/api/admin/ai/chat').send({ message: 'hello', lang: 'en' });
    expect(r.status).toBe(200);
    expect(r.body.data.message).toMatchObject({ text: 'Answer from OpenAI', provider: 'openai' });
    await superAdmin.put('/api/admin/ai/config').send({ enabled: true, primary: 'gemini', fallback: 'openai', dailyLimitPerUser: 50, fallbackPolicy: 'outage' });
  });

  it('falls back on a temporary outage (after one retry) under the default policy', async () => {
    let geminiCalls = 0;
    stubFetch((url) => {
      if (url.includes('generativelanguage')) {
        geminiCalls++;
        return json({ error: { message: 'The model is overloaded', status: 'UNAVAILABLE' } }, 503);
      }
      return json({ choices: [{ message: { content: 'OpenAI during outage' } }] });
    });
    const r = await superAdmin.post('/api/admin/ai/chat').send({ message: 'hello', lang: 'en' });
    expect(r.status).toBe(200);
    expect(r.body.data.message).toMatchObject({ provider: 'openai' });
    expect(geminiCalls).toBe(2); // one safe retry, never more
  });

  it('reports a clear error when no provider answers, and when the assistant is switched off', async () => {
    stubFetch(() => json({ error: { code: 'insufficient_quota' } }, 429));
    const r = await superAdmin.post('/api/admin/ai/chat').send({ message: 'hello', lang: 'en' });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('AI_PROVIDER_UNAVAILABLE');
    expect(r.body.error.message).toContain('quota');
    await AiConfig.updateOne({ key: 'ai' }, { $set: { enabled: false } });
    invalidateIntegrations();
    const off = await superAdmin.post('/api/admin/ai/chat').send({ message: 'hello', lang: 'en' });
    expect(off.status).toBe(503);
    expect(off.body.error.code).toBe('AI_DISABLED');
  });
});
