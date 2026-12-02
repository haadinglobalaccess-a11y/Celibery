/**
 * Public Customer Support API (/api/support-ai/*) — separate from the admin assistant
 * (/api/admin/ai/*, staff only). Anyone may chat when the store allows guests; order data follows
 * the verified session or a verification inside the tools. Limits: per IP per minute (shared store),
 * per conversation per day (service), ticket creation per IP per hour.
 */
import { personName } from '../../lib/person-name';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import { ah, ok } from '../../lib/http';
import { requireCustomer } from '../../middleware/auth';
import { limiter } from '../../middleware/security';
import { validate } from '../../middleware/validate';
import { SupportTicket } from '../../models';
import { createTicket, publicSupportConfig, publicTicket, rateMessage, supportChat, supportSettings, ticketFor } from './support.service';

export const supportRoutes = Router();

const token = z.string().regex(/^[A-Za-z0-9_-]{20,64}$/);
const lang = z.enum(['ar', 'en']).default('ar');
/** Per-minute chat limit per visitor IP; the configured value applies (default 8/min). */
const chatPerMinute = limiter(60_000, 30, 'support-chat');
/**
 * Spend guards (each message is a paid LLM call). The per-conversation daily limit alone can be
 * bypassed by starting a new conversation, so visitors are also capped per IP per day, and the
 * whole store per day (SUPPORT_AI_DAILY_PER_IP / SUPPORT_AI_DAILY_GLOBAL).
 */
const chatPerDay = limiter(24 * 3600_000, env.SUPPORT_AI_DAILY_PER_IP, 'support-chat-day');
const chatStoreDay = limiter(24 * 3600_000, env.SUPPORT_AI_DAILY_GLOBAL, 'support-chat-store-day', { keyGenerator: () => 'store' });
const ticketLimiter = limiter(60 * 60_000, 5, 'support-ticket');
const readLimiter = limiter(15 * 60_000, 60, 'support-read');

/** The configurable per-minute cap on top of the hard limiter (counted in memory per instance). */
const minuteHits = new Map<string, number[]>();
async function configuredRate(req: Request) {
  const s = await supportSettings();
  const key = req.ip ?? 'unknown';
  const now = Date.now();
  const recent = (minuteHits.get(key) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  minuteHits.set(key, recent);
  if (minuteHits.size > 5000) minuteHits.clear();
  return recent.length <= s.perMinute;
}

supportRoutes.get('/support-ai/config', ah(async (_req, res) => ok(res, await publicSupportConfig())));

supportRoutes.post(
  '/support-ai/chat',
  chatPerMinute,
  chatPerDay,
  chatStoreDay,
  validate(z.object({ token: token.optional(), message: z.string().trim().min(1).max(2000), lang })),
  ah(async (req, res) => {
    if (!(await configuredRate(req))) {
      res.setHeader('Retry-After', '30');
      return res.status(429).json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many messages. Please wait a moment.' } });
    }
    return ok(res, await supportChat({ req, token: req.body.token, message: req.body.message, lang: req.body.lang }));
  }),
);

supportRoutes.post(
  '/support-ai/feedback',
  readLimiter,
  validate(z.object({ token, messageId: z.string().regex(/^[a-f0-9]{24}$/i), rating: z.enum(['up', 'down', '']) })),
  ah(async (req, res) => ok(res, await rateMessage(req, req.body.token, req.body.messageId, req.body.rating))),
);

const ticketInput = z.object({
  token: token.optional(),
  name: z.union([z.literal(''), personName(1)]).default(''),
  email: z.string().trim().toLowerCase().email().max(200).optional().or(z.literal('')).transform((v) => v || undefined),
  phone: z.string().trim().regex(/^\+?\d{8,15}$/, 'Enter a phone number with digits only').optional().or(z.literal('')).transform((v) => v || undefined),
  message: z.string().trim().min(5, 'Please describe how we can help').max(4000),
  orderNumber: z.string().trim().toUpperCase().regex(/^CEL-\d{4,12}$/).optional().or(z.literal('')).transform((v) => v || undefined),
  lang,
});

supportRoutes.post(
  '/support-ai/tickets',
  ticketLimiter,
  validate(ticketInput),
  ah(async (req, res) => ok(res, await createTicket(req, req.body), 201)),
);

const refParam = z.object({ ref: z.string().trim().toUpperCase().regex(/^SUP-\d{4,12}$/) });

supportRoutes.get(
  '/support-ai/tickets/:ref',
  readLimiter,
  validate(refParam, 'params'),
  ah(async (req, res) => {
    const t = await ticketFor(req, req.params.ref, typeof req.query.token === 'string' ? req.query.token : undefined);
    return ok(res, publicTicket(t.toObject()));
  }),
);

supportRoutes.post(
  '/support-ai/tickets/:ref/reply',
  ticketLimiter,
  validate(refParam, 'params'),
  validate(z.object({ token: token.optional(), text: z.string().trim().min(1).max(4000) })),
  ah(async (req, res) => {
    const t = await ticketFor(req, req.params.ref, req.body.token);
    if (t.status === 'closed') return res.status(409).json({ ok: false, error: { code: 'TICKET_CLOSED', message: 'This request is closed. Please open a new one.' } });
    t.replies.push({ from: 'customer', text: req.body.text, at: new Date(), visibleToCustomer: true } as never);
    t.status = 'open';
    t.lastActivityAt = new Date();
    await t.save();
    return ok(res, publicTicket(t.toObject()));
  }),
);

supportRoutes.get(
  '/support-ai/my-tickets',
  requireCustomer,
  ah(async (req, res) => {
    const rows = await SupportTicket.find({ customer: req.user!.id }).sort({ lastActivityAt: -1 }).limit(30).lean();
    return ok(res, rows.map(publicTicket));
  }),
);
