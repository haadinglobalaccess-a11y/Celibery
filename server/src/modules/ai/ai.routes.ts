/**
 * Admin → AI Store Manager. Mounted under /api/admin/ai (staff session required by the admin router).
 *
 *  - Using the assistant needs reports:read, orders:read or products:read; every tool additionally
 *    checks its own permission (tools.ts), so a staff member never reaches data or actions outside
 *    their role through the AI.
 *  - Conversations and proposed actions belong to the staff member who created them.
 *  - Confirming a high-risk action (cancel/return an order, archive a product) needs a recent password
 *    (+2FA) proof, like other high-impact admin operations.
 *  - Configuration (on/off, providers, limits) is restricted to payments:manage — the Super
 *    Administrator by default — with step-up re-authentication. API keys themselves are managed with
 *    the other encrypted integration credentials (/api/admin/integrations/gemini|openai/...).
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { audit } from '../../lib/audit';
import { escapeRegex, ah, ok } from '../../lib/http';
import { requireAnyPermission, requirePermission, requireRecentAuth, requireRecentAuthForWrites } from '../../middleware/auth';
import { limiter } from '../../middleware/security';
import { q, validate } from '../../middleware/validate';
import { AiConfig, AiConversation, AiPendingAction, AiUsage } from '../../models';
import { notFound } from '../../lib/errors';
import { actionRisk, cancelAction, chatTurn, confirmAction, getAiConfig, providerStatus, publicAction } from './ai.service';
import { AI_PROVIDERS } from './providers';

export const adminAiRoutes = Router();

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);
const idParam = z.object({ id: objectId });
const useAi = requireAnyPermission('reports:read', 'orders:read', 'products:read');
/** Per staff member (not per IP): each chat turn can call the provider several times. */
const chatLimiter = limiter(60_000, 20, 'ai-chat', { keyGenerator: (req) => `user:${req.user?.id ?? req.ip}` });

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

const configInput = z
  .object({
    enabled: z.boolean(),
    primary: z.enum(['gemini', 'openai']),
    fallback: z.enum(['', 'gemini', 'openai']).default(''),
    dailyLimitPerUser: z.number().int().min(0).max(10_000),
  })
  .refine((c) => c.fallback !== c.primary, { message: 'The fallback must be a different provider', path: ['fallback'] });

const configRoutes = Router();
configRoutes.use(requirePermission('payments:manage'));
configRoutes.use(requireRecentAuthForWrites);

configRoutes.get(
  '/',
  ah(async (_req, res) => {
    const cfg = await getAiConfig();
    return ok(res, { enabled: cfg.enabled, primary: cfg.primary, fallback: cfg.fallback || '', dailyLimitPerUser: cfg.dailyLimitPerUser ?? 200, health: cfg.health ?? {}, providers: await providerStatus() });
  }),
);

configRoutes.put(
  '/',
  validate(configInput),
  ah(async (req, res) => {
    const body = req.body as z.infer<typeof configInput>;
    if (body.enabled) {
      const ready = (await providerStatus()).filter((p) => p.ready).map((p) => p.key);
      if (!ready.includes(body.primary)) {
        return res.status(422).json({ ok: false, error: { code: 'PROVIDER_NOT_READY', message: `Save, test and switch on the ${body.primary === 'gemini' ? 'Gemini' : 'OpenAI'} key below before enabling the AI Store Manager with it.` } });
      }
    }
    await AiConfig.updateOne({ key: 'ai' }, { $set: { ...body, updatedBy: req.user!.email } }, { upsert: true });
    await audit(req, 'ai_config', 'ai', 'ai', `enabled=${body.enabled} primary=${body.primary} fallback=${body.fallback || 'none'} limit=${body.dailyLimitPerUser}`);
    const cfg = await getAiConfig();
    return ok(res, { enabled: cfg.enabled, primary: cfg.primary, fallback: cfg.fallback || '', dailyLimitPerUser: cfg.dailyLimitPerUser, health: cfg.health ?? {}, providers: await providerStatus() });
  }),
);

/** Provider and model per provider for the storefront Customer Support assistant (separate from the admin assistant). */
const supportProviderInput = z
  .object({
    primary: z.enum(['gemini', 'openai']),
    fallback: z.enum(['', 'gemini', 'openai']).default(''),
    models: z.object({ gemini: z.string().trim().regex(/^([A-Za-z0-9._:-]{2,80})?$/).default(''), openai: z.string().trim().regex(/^([A-Za-z0-9._:-]{2,80})?$/).default('') }),
  })
  .refine((c) => c.fallback !== c.primary, { message: 'The fallback must be a different provider', path: ['fallback'] });

configRoutes.get(
  '/support',
  ah(async (_req, res) => {
    const doc = await AiConfig.findOne({ key: 'ai' }).select('support').lean();
    const s = doc?.support;
    return ok(res, { primary: s?.primary ?? 'gemini', fallback: s?.fallback ?? '', models: { gemini: s?.models?.gemini ?? '', openai: s?.models?.openai ?? '' }, providers: await providerStatus() });
  }),
);

configRoutes.put(
  '/support',
  validate(supportProviderInput),
  ah(async (req, res) => {
    const b = req.body as z.infer<typeof supportProviderInput>;
    await AiConfig.updateOne({ key: 'ai' }, { $set: { 'support.primary': b.primary, 'support.fallback': b.fallback, 'support.models': b.models } }, { upsert: true });
    await audit(req, 'ai_config', 'ai', 'support', `support primary=${b.primary} fallback=${b.fallback || 'none'} models=${JSON.stringify(b.models)}`);
    return ok(res, { ...b, providers: await providerStatus() });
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
