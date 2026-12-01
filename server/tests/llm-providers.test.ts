/**
 * Multi-LLM provider system (modules/ai/llm): adapters, key validation without prefix rules, the
 * real step-by-step connection test, provider switching, fallback policy, SSRF protection for
 * custom endpoints, secret protection and access control. Provider HTTP is mocked (shapes from the
 * providers' documented APIs); DNS for custom endpoints is mocked.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async (host: string) => (host.startsWith('internal.') ? [{ address: '10.1.2.3', family: 4 }] : [{ address: '93.184.216.34', family: 4 }])),
}));

import { AuditLog, IntegrationCredential } from '../src/models';
import { invalidateIntegrations, loadIntegrations } from '../src/integrations/credentials';
import { providerStatus } from '../src/modules/ai/engine';
import { chat, getProvider, testConnection } from '../src/modules/ai/providers';
import { assertPublicEndpoint, normaliseBaseUrl } from '../src/modules/ai/llm/safe-url';
import { rankChatModels, replacementFromError } from '../src/modules/ai/llm/connection';
import { client, createCustomer, createStaff, useDatabase } from './helpers';
import { json, providerApi } from './ai-mocks';

useDatabase();
afterEach(() => vi.unstubAllGlobals());

type Call = { url: string; init: RequestInit; body: Record<string, unknown> | null };
function stub(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url: String(url), init, body: typeof init.body === 'string' ? JSON.parse(init.body) : null });
      return handler(String(url), init);
    }),
  );
  return calls;
}
const realApis = () => stub((url, init) => providerApi(url, init.method) ?? json({ error: { message: 'not found' } }, 404));

// Test values only — never real keys. One in Google's classic format, one in a newer non-AIza format.
const GEMINI_CLASSIC = 'AIza' + 'G'.repeat(35);
const GEMINI_NEW_FORMAT = 'AQ.Ab8RN6' + 'x'.repeat(40);
const OPENAI_KEY = 'sk-proj-' + 'p'.repeat(48);
const CLAUDE_KEY = 'sk-ant-api03-' + 'c'.repeat(60);
const ALL_KEYS = [GEMINI_CLASSIC, GEMINI_NEW_FORMAT, OPENAI_KEY, CLAUDE_KEY];

let admin: Awaited<ReturnType<typeof createStaff>>;
const P = '/api/admin/ai/config/providers';

async function setUp(provider: string, values: Record<string, string>) {
  realApis();
  const saved = await admin.put(`${P}/${provider}`).send(values);
  expect(saved.status).toBe(200);
  const tested = await admin.post(`${P}/${provider}/test`);
  expect(tested.body.data.result.ok).toBe(true);
  expect((await admin.post(`${P}/${provider}/enable`).send({ enabled: true })).status).toBe(200);
  vi.unstubAllGlobals();
}

beforeAll(async () => {
  admin = await createStaff('admin');
});

describe('API key validation (the Gemini bug)', () => {
  it('accepts a Gemini key in the classic AIza format and in a newer format — no prefix rule', async () => {
    realApis();
    for (const key of [GEMINI_CLASSIC, GEMINI_NEW_FORMAT]) {
      const r = await admin.put(`${P}/gemini`).send({ apiKey: key, model: 'gemini-2.5-flash' });
      expect(r.status).toBe(200);
      expect(r.body.data.provider.apiKey.masked).toMatch(/•+.{4}$/);
      const t = await admin.post(`${P}/gemini/test`);
      expect(t.body.data.result.ok).toBe(true);
      expect(t.body.data.result.steps.map((s: { status: string }) => s.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
    }
    // The generic integrations route shares the same validation (it used to refuse non-AIza keys).
    expect((await admin.put('/api/admin/integrations/gemini/live/credentials').send({ values: { apiKey: GEMINI_NEW_FORMAT } })).status).toBe(200);
  });

  it('never rewrites the key: exactly what was saved is what the provider receives', async () => {
    const calls = realApis();
    await admin.put(`${P}/gemini`).send({ apiKey: GEMINI_NEW_FORMAT });
    await admin.post(`${P}/gemini/test`);
    const sent = calls.filter((c) => c.url.includes('generativelanguage')).map((c) => (c.init.headers as Record<string, string>)['x-goog-api-key']);
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent)).toEqual(new Set([GEMINI_NEW_FORMAT]));
  });

  it('refuses an obviously incomplete key and a model from another provider, with clear messages', async () => {
    const short = await admin.put(`${P}/gemini`).send({ apiKey: 'abc' });
    expect(short.status).toBe(400);
    expect(short.body.error.details.fieldErrors.apiKey[0]).toContain('too short');
    const wrongFamily = await admin.put(`${P}/gemini`).send({ model: 'gpt-4o-mini' });
    expect(wrongFamily.body.error.details.fieldErrors.model[0]).toContain('not a Google Gemini model');
    expect((await admin.put(`${P}/anthropic`).send({ model: 'gemini-2.5-flash' })).status).toBe(400);
    expect((await admin.put(`${P}/unknown-ai`).send({ apiKey: 'x'.repeat(20) })).status).toBe(400);
  });
});

describe('connection test (real steps, real provider answers)', () => {
  it('an invalid key fails at the key step with the provider reason, and the provider cannot be enabled', async () => {
    stub(() => json({ error: { code: 401, message: 'API key not valid. Please pass a valid API key.', status: 'UNAUTHENTICATED' } }, 401));
    await admin.put(`${P}/gemini`).send({ apiKey: GEMINI_CLASSIC });
    const t = await admin.post(`${P}/gemini/test`);
    const steps = t.body.data.result.steps;
    expect(t.body.data.result.ok).toBe(false);
    expect(t.body.data.result.errorKind).toBe('auth');
    expect(steps[1]).toMatchObject({ step: 'auth', status: 'failed' });
    expect(steps[1].message).toContain('rejected the API key');
    expect(JSON.stringify(t.body)).not.toContain(GEMINI_CLASSIC);
    const en = await admin.post(`${P}/gemini/enable`).send({ enabled: true });
    expect(en.body.error.code).toBe('NOT_VERIFIED');
  });

  it('an empty key and a missing custom URL fail at the configuration step without calling anyone', async () => {
    const calls = stub(() => json({}));
    const r = await testConnection('openai', { apiKey: '' });
    expect(r.steps[0]).toMatchObject({ step: 'config', status: 'failed' });
    expect(r.steps[0].message).toContain('No API key');
    const c = await testConnection('custom', { model: 'm' });
    expect(c.steps[0].message).toContain('No base URL');
    expect(calls.length).toBe(0);
  });

  it('a model the key cannot use fails at the model step and lists available models', async () => {
    realApis();
    const r = await testConnection('openai', { apiKey: OPENAI_KEY, model: 'gpt-does-not-exist' });
    expect(r.steps.find((s) => s.step === 'model')).toMatchObject({ status: 'failed' });
    expect(r.models).toContain('gpt-4o-mini');
    expect(r.errorKind).toBe('model_not_found');
  });

  it('a listed model that is retired for this key: finds and recommends one that really answers', async () => {
    const tried: string[] = [];
    stub((url) => {
      if (/\/models\?/.test(url)) return json({ models: ['gemini-2.5-flash', 'gemini-3.8-flash', 'text-embedding-004', 'gemini-3.8-flash-tts'].map((m) => ({ name: `models/${m}` })) });
      const model = /models\/([^:]+):generateContent/.exec(url)?.[1] ?? '';
      tried.push(model);
      if (model === 'gemini-2.5-flash')
        return json({ error: { code: 404, status: 'NOT_FOUND', message: 'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features.' } }, 404);
      return json({ candidates: [{ content: { role: 'model', parts: [{ text: 'OK' }] } }] });
    });
    const r = await testConnection('gemini', { apiKey: GEMINI_CLASSIC, model: 'gemini-2.5-flash' });
    expect(r.ok).toBe(false);
    expect(r.errorKind).toBe('model_not_found');
    expect(r.recommendedModel).toBe('gemini-3.8-flash');
    expect(r.steps.at(-1)).toMatchObject({ step: 'suggest', status: 'warning' });
    expect(tried).toEqual(['gemini-2.5-flash', 'gemini-3.8-flash']); // the provider's own hint first, no embedding/tts models
  });

  it('ranks chat models and reads the replacement from provider errors', () => {
    expect(rankChatModels(['gemini-2.5-flash', 'gemini-3.8-flash-lite', 'gemini-3.8-flash', 'gemini-3.8-pro-preview-09-2026', 'text-embedding-004'])[0]).toBe('gemini-3.8-flash');
    expect(replacementFromError('Please update your code to use models/gemini-3.8-flash for the latest')).toBe('gemini-3.8-flash');
    expect(replacementFromError('The model was not found')).toBeNull();
  });

  it('distinguishes quota, rate limit (retried once), permission, timeout and network failures', async () => {
    const kinds: Record<string, string> = {};
    stub(() => json({ error: { message: 'You exceeded your current quota', type: 'insufficient_quota' } }, 429));
    kinds.quota = (await testConnection('openai', { apiKey: OPENAI_KEY })).errorKind!;
    const calls = stub(() => json({ error: { message: "Rate limit reached" } }, 429));
    kinds.rate = (await testConnection('openai', { apiKey: OPENAI_KEY })).errorKind!;
    expect(calls.length).toBe(2); // one safe retry
    stub(() => json({ type: 'error', error: { type: 'permission_error', message: 'no access' } }, 403));
    kinds.permission = (await testConnection('anthropic', { apiKey: CLAUDE_KEY })).errorKind!;
    stub(() => {
      const e = new Error('timeout');
      e.name = 'TimeoutError';
      throw e;
    });
    kinds.timeout = (await testConnection('groq', { apiKey: 'gsk_' + 'g'.repeat(40) })).errorKind!;
    stub(() => {
      throw new TypeError('fetch failed');
    });
    kinds.network = (await testConnection('openrouter', { apiKey: 'sk-or-v1-' + 'o'.repeat(40) })).errorKind!;
    expect(kinds).toEqual({ quota: 'quota', rate: 'rate_limit', permission: 'permission', timeout: 'timeout', network: 'network' });
  });
});

describe('adapters speak each provider\'s documented API', () => {
  const req = { system: 'sys', messages: [{ role: 'user' as const, text: 'hi' }], tools: [{ name: 'lookup', description: 'd', parameters: { type: 'object' as const, properties: { q: { type: 'string' as const } } } }] };

  it('Anthropic: x-api-key + version header, input_schema tools, tool_result turns, no temperature', async () => {
    const calls = stub(() => json({ model: 'claude-opus-5-5', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 'tu_1', name: 'lookup', input: { q: 'x' } }], stop_reason: 'tool_use', usage: { input_tokens: 3, output_tokens: 2 } }));
    const r = await chat('anthropic', { apiKey: CLAUDE_KEY }, req);
    const h = calls[0].init.headers as Record<string, string>;
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
    expect(h['x-api-key']).toBe(CLAUDE_KEY);
    expect(h['anthropic-version']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(calls[0].body).toMatchObject({ model: 'claude-opus-5-5', system: 'sys', tools: [{ name: 'lookup', input_schema: { type: 'object' } }] });
    expect(calls[0].body).not.toHaveProperty('temperature');
    expect(r.toolCalls).toEqual([{ id: 'tu_1', name: 'lookup', args: { q: 'x' } }]);
    // Next turn: the assistant turn (thinking + tool_use) goes back unchanged, then the tool result.
    const next = stub(() => json({ content: [{ type: 'text', text: 'done' }], usage: {} }));
    await chat('anthropic', { apiKey: CLAUDE_KEY }, { ...req, messages: [...req.messages, { role: 'assistant', text: '', toolCalls: r.toolCalls, raw: r.raw, provider: 'anthropic' }, { role: 'tool', callId: 'tu_1', name: 'lookup', result: { ok: 1 } }] });
    const msgs = next[0].body!.messages as { role: string; content: { type: string; tool_use_id?: string }[] }[];
    expect(msgs[1].content.map((b) => b.type)).toEqual(['thinking', 'tool_use']);
    expect(msgs[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'tu_1' });
  });

  it('OpenAI-compatible providers use their own base URLs; OpenAI reasoning models get no temperature', async () => {
    const calls = stub((url) => providerApi(url, 'POST')!);
    await chat('openrouter', { apiKey: 'k'.repeat(20), model: 'openai/gpt-4o-mini' }, req);
    await chat('groq', { apiKey: 'k'.repeat(20) }, req);
    await chat('openai', { apiKey: OPENAI_KEY, model: 'gpt-5' }, req);
    await chat('openai', { apiKey: OPENAI_KEY, model: 'gpt-4o-mini' }, req);
    expect(calls.map((c) => c.url)).toEqual([
      'https://openrouter.ai/api/v1/chat/completions',
      'https://api.groq.com/openai/v1/chat/completions',
      'https://api.openai.com/v1/chat/completions',
      'https://api.openai.com/v1/chat/completions',
    ]);
    expect(calls[2].body).not.toHaveProperty('temperature');
    expect(calls[3].body).toMatchObject({ temperature: 0.2, max_completion_tokens: 2048 });
    expect(calls[1].body).toHaveProperty('max_tokens');
    expect(getProvider('groq').defaultModel).toBe('llama-3.3-70b-versatile');
  });
});

describe('custom OpenAI-compatible endpoint and SSRF protection', () => {
  it('refuses non-HTTPS, loopback, private and internal endpoints when saving and before every call', async () => {
    for (const bad of ['http://llm.example.com/v1', 'https://127.0.0.1/v1', 'https://10.0.0.1/v1', 'https://[::1]/v1', 'https://localhost/v1', 'https://metadata.google.internal/v1', 'https://user:pw@llm.example.com/v1', 'https://llm.example.com/v1?x=1']) {
      expect(() => normaliseBaseUrl(bad)).toThrow();
      expect((await admin.put(`${P}/custom`).send({ baseUrl: bad })).status).toBe(400);
    }
    // A public-looking name that resolves to a private address is caught by the DNS check.
    await expect(assertPublicEndpoint('https://internal.llm.example.com/v1')).rejects.toThrow(/private or internal/);
    const r = await testConnection('custom', { baseUrl: 'https://internal.llm.example.com/v1', model: 'local-model', apiKey: 'k'.repeat(20) });
    expect(r.steps[0]).toMatchObject({ step: 'config', status: 'failed' });
  });

  it('works end to end with a public HTTPS endpoint and refuses redirects', async () => {
    const calls = realApis();
    const saved = await admin.put(`${P}/custom`).send({ baseUrl: 'https://llm.example.com/v1/', model: 'local-model', apiKey: 'custom-key-123456' });
    expect(saved.status).toBe(200);
    const t = await admin.post(`${P}/custom/test`);
    expect(t.body.data.result.ok).toBe(true);
    expect(calls.map((c) => c.url)).toEqual(['https://llm.example.com/v1/models', 'https://llm.example.com/v1/chat/completions']);
    expect(calls.every((c) => c.init.redirect === 'error')).toBe(true);
  });
});

describe('switching providers, persistence and fallback', () => {
  it('Gemini → OpenAI → Claude: every request uses the newly selected provider and model', async () => {
    await setUp('gemini', { apiKey: GEMINI_CLASSIC, model: 'gemini-2.5-pro' });
    await setUp('openai', { apiKey: OPENAI_KEY, model: 'gpt-4.1' });
    await setUp('anthropic', { apiKey: CLAUDE_KEY, model: 'claude-sonnet-5-5' });
    const served: string[] = [];
    for (const [primary, host, model] of [
      ['gemini', 'generativelanguage', 'gemini-2.5-pro'],
      ['openai', 'api.openai.com', 'gpt-4.1'],
      ['anthropic', 'api.anthropic.com', 'claude-sonnet-5-5'],
    ] as const) {
      expect((await admin.put('/api/admin/ai/config').send({ enabled: true, primary, fallback: '', dailyLimitPerUser: 100 })).status).toBe(200);
      const calls = realApis();
      const r = await admin.post('/api/admin/ai/chat').send({ message: 'hello', lang: 'en' });
      expect(r.status).toBe(200);
      served.push(r.body.data.message.provider);
      expect(calls.every((c) => c.url.includes(host))).toBe(true);
      const sentModel = String(calls[0].body?.model ?? calls[0].url);
      expect(sentModel).toContain(model);
    }
    expect(served).toEqual(['gemini', 'openai', 'anthropic']);
  });

  it('configuration survives a restart: a fresh read from the database gives the same providers', async () => {
    invalidateIntegrations();
    await loadIntegrations(true);
    const status = await providerStatus();
    expect(status.find((p) => p.key === 'anthropic')).toMatchObject({ ready: true, model: 'claude-sonnet-5-5' });
    const cfg = await admin.get('/api/admin/ai/config');
    expect(cfg.body.data).toMatchObject({ primary: 'anthropic', fallbackPolicy: 'outage' });
  });

  it('a provider used by an enabled assistant cannot be removed or switched off', async () => {
    expect((await admin.delete(`${P}/anthropic`)).body.error.code).toBe('PROVIDER_IN_USE');
    expect((await admin.post(`${P}/anthropic/enable`).send({ enabled: false })).body.error.code).toBe('PROVIDER_IN_USE');
    expect((await admin.delete(`${P}/groq`)).status).toBe(200); // not in use (and nothing saved)
  });

  it('replacing the key of a provider in use is tested first; a failing key is not saved', async () => {
    stub(() => json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401));
    const r = await admin.put(`${P}/anthropic`).send({ apiKey: 'sk-ant-api03-' + 'z'.repeat(60) });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('VERIFICATION_FAILED');
    vi.unstubAllGlobals();
    const list = await admin.get(P);
    expect(list.body.data.find((p: { key: string }) => p.key === 'anthropic').apiKey.masked.endsWith(CLAUDE_KEY.slice(-4))).toBe(true);
  });
});

describe('secrets and access control', () => {
  it('keys are encrypted at rest and never appear in API responses, error messages or the audit log', async () => {
    const docs = JSON.stringify(await IntegrationCredential.find().select('+modes.live.secrets +modes.test.secrets').lean());
    const audits = JSON.stringify(await AuditLog.find({ entity: 'integration' }).lean());
    expect(audits).toContain('credentials_update'); // the audit log is not empty — key changes are recorded, without the key
    const listed = JSON.stringify((await admin.get(P)).body) + JSON.stringify((await admin.get('/api/admin/ai/config')).body) + JSON.stringify((await admin.get('/api/admin/integrations')).body);
    for (const key of ALL_KEYS) {
      expect(docs).not.toContain(key);
      expect(audits).not.toContain(key);
      expect(listed).not.toContain(key);
    }
  });

  it('only staff with payments:manage reach provider settings; customers and guests never do', async () => {
    const administrator = await createStaff('administrator');
    expect((await administrator.get(P)).status).toBe(403);
    expect((await administrator.put(`${P}/openai`).send({ apiKey: OPENAI_KEY })).status).toBe(403);
    expect((await administrator.post(`${P}/openai/test`)).status).toBe(403);
    const { c } = await createCustomer();
    expect((await c.get(P)).status).toBe(403);
    expect((await client().get(P)).status).toBe(401);
    expect((await client().put(`${P}/openai`).send({ apiKey: OPENAI_KEY })).status).toBe(401);
  });
});
