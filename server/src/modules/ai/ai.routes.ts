/**
 * Admin → AI Store Manager. Mounted under /api/admin/ai (staff session required by the admin router).
 *
 *  - Using the assistant needs reports:read, orders:read or products:read; every tool additionally
 *    checks its own permission (tools.ts), so a staff member never reaches data or actions outside
 *    their role through the AI.
 *  - Conversations and proposed actions belong to the staff member who created them.
 *  - Confirming a high-risk action (cancel/return an order, archive a product) needs a recent password
 *    (+2FA) proof, like other high-impact admin operations.
 *  - Configuration (on/off, providers, keys, models, fallback policy, limits) is restricted to
 *    payments:manage — the Super Administrator by default — with step-up re-authentication for every
 *    change. API keys are stored encrypted in the integration store (/config/providers/*).
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { audit } from '../../lib/audit';
import { escapeRegex, ah, ok } from '../../lib/http';
import { requireAnyPermission, requirePermission, requireRecentAuth, requireRecentAuthForWrites } from '../../middleware/auth';
import { ipKey, limiter } from '../../middleware/security';
import { q, validate } from '../../middleware/validate';
import { AiConfig, AiConversation, AiPendingAction, AiUsage } from '../../models';
import { notFound } from '../../lib/errors';
import { actionRisk, cancelAction, chatTurn, confirmAction, getAiConfig, providerStatus, publicAction } from './ai.service';
import { AI_PROVIDERS, AiProviderError, describeError, isAiProvider, MODEL_ID_RX, providerMeta, type AiProviderKey } from './providers';
import { listProviderModels, listProviders, removeProvider, saveProvider, setProviderEnabled, testProvider } from './llm/config.service';

export const adminAiRoutes = Router();

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);
const idParam = z.object({ id: objectId });
const useAi = requireAnyPermission('reports:read', 'orders:read', 'products:read');
/** Per staff member (not per IP): each chat turn can call the provider several times. */
const chatLimiter = limiter(60_000, 20, 'ai-chat', { keyGenerator: (req) => `user:${req.user?.id ?? ipKey(req)}` });

// ---- Status (who may use it, is it ready) -------------------------------------------------------

adminAiRoutes.get(
  '/status',
  useAi,
  ah(async (req, res) => {
    const cfg = await getAiConfig();
    const providers = await providerStatus();
    const order = [cfg.primary, ...(cfg.fallback ? [cfg.fallback] : [])];
    return ok(res, {
      enabled: cfg.enabled,
      ready: cfg.enabled && providers.some((p) => p.ready && order.includes(p.key)),
      primary: cfg.primary,
      fallback: cfg.fallback || null,
      providers: providers.map((p) => ({ ...p, health: (cfg.health as Record<string, unknown> | undefined)?.[p.key] ?? {} })),
      canConfigure: req.user!.permissions.has('payments:manage'),
    });
  }),
);

// ---- Chat ----------------------------------------------------------------------------------------

const chatInput = z.object({
  conversationId: objectId.optional(),
  message: z.string().trim().min(1, 'Type a question').max(4000),
  lang: z.enum(['ar', 'en']).default('en'),
});

adminAiRoutes.post(
  '/chat',
  useAi,
  chatLimiter,
  validate(chatInput),
  ah(async (req, res) => {
    const r = await chatTurn({ user: req.user!, req, conversationId: req.body.conversationId, message: req.body.message, lang: req.body.lang });
    return ok(res, r);
  }),
);

// ---- Conversations (own only) --------------------------------------------------------------------

const convQuery = z.object({ q: z.string().trim().max(80).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });

adminAiRoutes.get(
  '/conversations',
  useAi,
  validate(convQuery, 'query'),
  ah(async (req, res) => {
    const query = q(req, convQuery);
    const filter: Record<string, unknown> = { user: req.user!.id };
    if (query.q) {
      const rx = new RegExp(escapeRegex(query.q), 'i');
      filter.$or = [{ title: rx }, { 'messages.text': rx }];
    }
    const rows = await AiConversation.find(filter).select('title updatedAt createdAt').sort({ updatedAt: -1 }).limit(query.limit).lean();
    return ok(res, rows.map((c) => ({ id: String(c._id), title: c.title, updatedAt: c.updatedAt, createdAt: c.createdAt })));
  }),
);

adminAiRoutes.get(
  '/conversations/:id',
  useAi,
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const c = await AiConversation.findOne({ _id: req.params.id, user: req.user!.id }).lean();
    if (!c) throw notFound('Conversation');
    const ids = c.messages.flatMap((m) => m.actions ?? []);
    const actions = ids.length ? await AiPendingAction.find({ _id: { $in: ids }, user: req.user!.id }).lean() : [];
    const byId = new Map(actions.map((a) => [String(a._id), publicAction(a)]));
    return ok(res, {
      id: String(c._id),
      title: c.title,
      messages: c.messages.map((m) => ({
        id: String((m as unknown as { _id: unknown })._id),
        role: m.role,
        text: m.text,
        blocks: m.blocks ?? [],
        provider: m.provider,
        at: m.at,
        actions: (m.actions ?? []).map((a) => byId.get(String(a))).filter(Boolean),
      })),
    });
  }),
);

adminAiRoutes.delete(
  '/conversations/:id',
  useAi,
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const r = await AiConversation.deleteOne({ _id: req.params.id, user: req.user!.id });
    if (!r.deletedCount) throw notFound('Conversation');
    await AiPendingAction.updateMany({ conversation: req.params.id, user: req.user!.id, status: 'pending' }, { $set: { status: 'cancelled', result: 'Conversation deleted' } });
    return ok(res, { deleted: true });
  }),
);

// ---- Proposed actions ----------------------------------------------------------------------------

/** High-risk proposals need a recent password (+2FA) proof; the admin UI prompts and retries. */
async function stepUpForHighRisk(req: Request, res: Response, next: NextFunction) {
  try {
    const risk = await actionRisk(req.params.id, req.user!.id);
    if (risk === 'high') return requireRecentAuth(req, res, next);
    return next();
  } catch (e) {
    return next(e);
  }
}

adminAiRoutes.post(
  '/actions/:id/confirm',
  useAi,
  validate(idParam, 'params'),
  stepUpForHighRisk,
  ah(async (req, res) => {
    const r = await confirmAction(req.params.id, req.user!, req);
    await audit(req, 'ai_confirm', 'ai_action', req.params.id, `${r.tool}: ${r.status} — ${r.summary}`);
    return ok(res, r);
  }),
);

adminAiRoutes.post(
  '/actions/:id/cancel',
  useAi,
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const r = await cancelAction(req.params.id, req.user!);
    await audit(req, 'ai_cancel', 'ai_action', req.params.id, r.summary);
    return ok(res, r);
  }),
);

// ---- Configuration and usage (Super Administrator) ----------------------------------------------

const providerEnum = z.enum(AI_PROVIDERS);
const configInput = z
  .object({
    enabled: z.boolean(),
    primary: providerEnum,
    fallback: z.union([z.literal(''), providerEnum]).default(''),
    dailyLimitPerUser: z.number().int().min(0).max(10_000),
    fallbackPolicy: z.enum(['outage', 'any_error']).optional(),
    generation: z.object({ temperature: z.number().min(0).max(2), maxOutputTokens: z.number().int().min(256).max(16_384), timeoutSeconds: z.number().int().min(10).max(120) }).optional(),
  })
  .refine((c) => c.fallback !== c.primary, { message: 'The fallback must be a different provider', path: ['fallback'] });

async function configView() {
  const cfg = await getAiConfig();
  const doc = await AiConfig.findOne({ key: 'ai' }).select('fallbackPolicy generation').lean();
  return {
    enabled: cfg.enabled,
    primary: cfg.primary,
    fallback: cfg.fallback || '',
    dailyLimitPerUser: cfg.dailyLimitPerUser ?? 200,
    fallbackPolicy: doc?.fallbackPolicy === 'any_error' ? 'any_error' : 'outage',
    generation: { temperature: doc?.generation?.temperature ?? 0.2, maxOutputTokens: doc?.generation?.maxOutputTokens ?? 2048, timeoutSeconds: doc?.generation?.timeoutSeconds ?? 45 },
    health: cfg.health ?? {},
    providers: await providerStatus(),
  };
}

const configRoutes = Router();
configRoutes.use(requirePermission('payments:manage'));
configRoutes.use(requireRecentAuthForWrites);

configRoutes.get('/', ah(async (_req, res) => ok(res, await configView())));

configRoutes.put(
  '/',
  validate(configInput),
  ah(async (req, res) => {
    const body = req.body as z.infer<typeof configInput>;
    if (body.enabled) {
      const ready = (await providerStatus()).filter((p) => p.ready).map((p) => p.key);
      if (!ready.includes(body.primary)) {
        return res.status(422).json({ ok: false, error: { code: 'PROVIDER_NOT_READY', message: `Save, test and switch on the ${providerMeta(body.primary).label} key below before enabling the AI Store Manager with it.` } });
      }
    }
    const { generation, fallbackPolicy, ...rest } = body;
    const set: Record<string, unknown> = { ...rest, updatedBy: req.user!.email };
    if (fallbackPolicy) set.fallbackPolicy = fallbackPolicy;
    if (generation) set.generation = generation;
    await AiConfig.updateOne({ key: 'ai' }, { $set: set }, { upsert: true });
    await audit(req, 'ai_config', 'ai', 'ai', `enabled=${body.enabled} primary=${body.primary} fallback=${body.fallback || 'none'} policy=${fallbackPolicy ?? 'unchanged'} limit=${body.dailyLimitPerUser}`);
    return ok(res, await configView());
  }),
);

/** Provider and model per provider for the storefront Customer Support assistant (separate from the admin assistant). */
const modelField = z
  .string()
  .trim()
  .max(120)
  .refine((v) => v === '' || MODEL_ID_RX.test(v), 'Invalid model ID');
const supportProviderInput = z
  .object({
    primary: providerEnum,
    fallback: z.union([z.literal(''), providerEnum]).default(''),
    models: z.partialRecord(providerEnum, modelField).default({}),
  })
  .refine((c) => c.fallback !== c.primary, { message: 'The fallback must be a different provider', path: ['fallback'] });

const supportModels = (m?: Partial<Record<string, string | null | undefined>> | null) => Object.fromEntries(AI_PROVIDERS.map((k) => [k, m?.[k] ?? ''])) as Record<AiProviderKey, string>;

configRoutes.get(
  '/support',
  ah(async (_req, res) => {
    const doc = await AiConfig.findOne({ key: 'ai' }).select('support').lean();
    const s = doc?.support;
    return ok(res, { primary: s?.primary ?? 'gemini', fallback: s?.fallback ?? '', models: supportModels(s?.models as Record<string, string> | undefined), providers: await providerStatus() });
  }),
);

configRoutes.put(
  '/support',
  validate(supportProviderInput),
  ah(async (req, res) => {
    const b = req.body as z.infer<typeof supportProviderInput>;
    const models = supportModels(b.models);
    await AiConfig.updateOne({ key: 'ai' }, { $set: { 'support.primary': b.primary, 'support.fallback': b.fallback, 'support.models': models } }, { upsert: true });
    await audit(req, 'ai_config', 'ai', 'support', `support primary=${b.primary} fallback=${b.fallback || 'none'}`);
    return ok(res, { primary: b.primary, fallback: b.fallback, models, providers: await providerStatus() });
  }),
);

// ---- Provider credentials, models and connection tests ------------------------------------------

const providerParam = z.object({ provider: z.string().refine(isAiProvider, 'Unsupported AI provider') });
const nullableField = (max: number) => z.string().trim().max(max).nullable().optional();
const providerInput = z.object({ apiKey: nullableField(1000), model: nullableField(120), baseUrl: nullableField(300) }).strict();
const providerTestLimiter = limiter(10 * 60_000, 30, 'ai-provider-test', { keyGenerator: (req) => `user:${req.user?.id ?? ipKey(req)}` });
const actorOf = (req: Request) => `${req.user!.name} <${req.user!.email}>`;

configRoutes.get('/providers', ah(async (_req, res) => ok(res, await listProviders())));

configRoutes.put(
  '/providers/:provider',
  validate(providerParam, 'params'),
  validate(providerInput),
  ah(async (req, res) => {
    const key = req.params.provider as AiProviderKey;
    const r = await saveProvider(key, req.body, actorOf(req));
    // Never the key itself: only which fields changed.
    await audit(req, 'credentials_update', 'integration', key, `AI provider: ${r.changedFields.map((f) => (f === 'apiKey' && !req.body.apiKey ? 'apiKey (removed)' : f)).join(', ') || 'no change'}`);
    return ok(res, r);
  }),
);

configRoutes.post(
  '/providers/:provider/test',
  providerTestLimiter,
  validate(providerParam, 'params'),
  validate(z.object({ model: z.string().trim().max(120).refine((v) => MODEL_ID_RX.test(v), 'Invalid model ID').optional() })),
  ah(async (req, res) => {
    const key = req.params.provider as AiProviderKey;
    const r = await testProvider(key, req.body.model);
    await audit(req, 'credentials_verify', 'integration', key, `AI provider test: ${r.result.ok ? 'ok' : `failed (${r.result.errorKind})`}`);
    return ok(res, r);
  }),
);

configRoutes.post(
  '/providers/:provider/models',
  providerTestLimiter,
  validate(providerParam, 'params'),
  ah(async (req, res) => {
    try {
      return ok(res, await listProviderModels(req.params.provider as AiProviderKey));
    } catch (e) {
      if (!(e instanceof AiProviderError)) throw e;
      const d = describeError(e);
      return res.status(422).json({ ok: false, error: { code: 'MODEL_LIST_FAILED', message: d.message, details: { kind: d.kind } } });
    }
  }),
);

configRoutes.post(
  '/providers/:provider/enable',
  validate(providerParam, 'params'),
  validate(z.object({ enabled: z.boolean() })),
  ah(async (req, res) => {
    const key = req.params.provider as AiProviderKey;
    const v = await setProviderEnabled(key, req.body.enabled, actorOf(req));
    await audit(req, req.body.enabled ? 'integration_enable' : 'integration_disable', 'integration', key, 'AI provider');
    return ok(res, v);
  }),
);

configRoutes.delete(
  '/providers/:provider',
  validate(providerParam, 'params'),
  ah(async (req, res) => {
    const key = req.params.provider as AiProviderKey;
    const r = await removeProvider(key);
    await audit(req, 'credentials_remove', 'integration', key, 'AI provider configuration removed');
    return ok(res, r);
  }),
);

configRoutes.get(
  '/usage',
  ah(async (_req, res) => {
    const since = new Date(Date.now() - 30 * 86_400_000 + 3 * 3600_000).toISOString().slice(0, 10);
    const rows = await AiUsage.find({ day: { $gte: since } }).sort({ day: 1 }).lean();
    const totals = Object.fromEntries(
      AI_PROVIDERS.flatMap((p) => [p, `support:${p}`]).map((p) => {
        const mine = rows.filter((r) => r.provider === p);
        const sum = (k: string) => mine.reduce((a, r) => a + Number((r as Record<string, unknown>)[k] ?? 0), 0);
        return [p, { requests: sum('requests'), errors: sum('errors'), inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), toolCalls: sum('toolCalls') }];
      }),
    );
    const conversations = await AiConversation.countDocuments({ updatedAt: { $gte: new Date(Date.now() - 30 * 86_400_000) } });
    return ok(res, {
      since,
      totals,
      daily: rows.map((r) => ({ day: r.day, provider: r.provider, requests: r.requests, errors: r.errors, inputTokens: r.inputTokens, outputTokens: r.outputTokens })),
      conversations,
      cost: 'Token counts are reported by the provider. Prices depend on your plan and model — see the provider\'s billing page.',
    });
  }),
);

adminAiRoutes.use('/config', configRoutes);
