/**
 * Admin → Customer Support (/api/admin/support/*, staff session required by the admin router).
 *  - viewing conversations and tickets: customers:read (they contain customer messages);
 *  - replying, assigning, changing ticket status: customers:read + orders:write (support staff);
 *  - chatbot behaviour (on/off, guests, welcome text, hours, languages, channels, limits): settings:write;
 *  - which AI provider/model the chatbot uses: payments:manage, in /api/admin/ai/config (with the keys).
 */
import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../lib/audit';
import { notFound } from '../../lib/errors';
import { ah, ok } from '../../lib/http';
import { requirePermission } from '../../middleware/auth';
import { q, validate } from '../../middleware/validate';
import { AiConfig, SupportConversation, SupportTicket, TICKET_STATUSES, User } from '../../models';
import { riyadhDay } from '../ai/engine';
import { supportSettings } from './support.service';

export const adminSupportRoutes = Router();

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);
const idParam = z.object({ id: objectId });
const canView = requirePermission('customers:read');
const canHandle = requirePermission('customers:read', 'orders:write');

adminSupportRoutes.get(
  '/overview',
  canView,
  ah(async (_req, res) => {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [convs, byStatus, unassigned] = await Promise.all([
      SupportConversation.find({ lastMessageAt: { $gte: since } }).select('createdAt messages.role messages.at positive negative escalated').lean(),
      SupportTicket.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      SupportTicket.countDocuments({ status: { $in: ['open', 'pending'] }, assignedTo: { $exists: false } }),
    ]);
    const days = new Map<string, { conversations: number; messages: number }>();
    let up = 0;
    let down = 0;
    let escalated = 0;
    for (const c of convs) {
      up += c.positive ?? 0;
      down += c.negative ?? 0;
      if (c.escalated) escalated++;
      const d = riyadhDay(new Date(c.createdAt as Date));
      const row = days.get(d) ?? { conversations: 0, messages: 0 };
      row.conversations++;
      row.messages += (c.messages ?? []).filter((m) => m.role === 'user').length;
      days.set(d, row);
    }
    return ok(res, {
      conversations30d: convs.length,
      escalated30d: escalated,
      satisfaction: { up, down, pct: up + down ? Math.round((up / (up + down)) * 1000) / 10 : null },
      tickets: Object.fromEntries(byStatus.map((s) => [s._id, s.n])),
      unassignedOpen: unassigned,
      daily: [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, ...v })),
    });
  }),
);

const convQuery = z.object({ filter: z.enum(['all', 'negative', 'escalated']).default('all'), page: z.coerce.number().int().min(1).default(1) });
adminSupportRoutes.get(
  '/conversations',
  canView,
  validate(convQuery, 'query'),
  ah(async (req, res) => {
    const query = q(req, convQuery);
    const filter: Record<string, unknown> = {};
    if (query.filter === 'negative') filter.negative = { $gt: 0 };
    if (query.filter === 'escalated') filter.escalated = true;
    const limit = 30;
    const [rows, total] = await Promise.all([
      SupportConversation.find(filter).sort({ lastMessageAt: -1 }).skip((query.page - 1) * limit).limit(limit).populate('customer', 'name').lean(),
      SupportConversation.countDocuments(filter),
    ]);
    return ok(
      res,
      rows.map((c) => ({
        id: String(c._id),
        customer: (c.customer as unknown as { name?: string } | null)?.name ?? null,
        lang: c.lang,
        messages: c.messages.length,
        firstQuestion: c.messages.find((m) => m.role === 'user')?.text?.slice(0, 160) ?? '',
        positive: c.positive ?? 0,
        negative: c.negative ?? 0,
        escalated: c.escalated,
        lastMessageAt: c.lastMessageAt,
      })),
      200,
      { total, page: query.page, pages: Math.max(1, Math.ceil(total / limit)) },
    );
  }),
);

adminSupportRoutes.get(
  '/conversations/:id',
  canView,
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const c = await SupportConversation.findById(req.params.id).populate('customer', 'name email').lean();
    if (!c) throw notFound('Conversation');
    await audit(req, 'view', 'support_conversation', req.params.id);
    return ok(res, {
      id: String(c._id),
      customer: c.customer ?? null,
      lang: c.lang,
      escalated: c.escalated,
      ticket: c.ticket ? String(c.ticket) : null,
      messages: c.messages.map((m) => ({ id: String((m as unknown as { _id: unknown })._id), role: m.role, text: m.text, blocks: m.blocks ?? [], toolTrace: m.toolTrace ?? [], rating: m.rating, provider: m.provider, at: m.at })),
    });
  }),
);

const ticketQuery = z.object({ status: z.enum(TICKET_STATUSES).optional(), mine: z.enum(['1']).optional(), page: z.coerce.number().int().min(1).default(1) });
adminSupportRoutes.get(
  '/tickets',
  canView,
  validate(ticketQuery, 'query'),
  ah(async (req, res) => {
    const query = q(req, ticketQuery);
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.mine) filter.assignedTo = req.user!.id;
    const limit = 30;
    const [rows, total] = await Promise.all([
      SupportTicket.find(filter).sort({ lastActivityAt: -1 }).skip((query.page - 1) * limit).limit(limit).populate('assignedTo', 'name').lean(),
      SupportTicket.countDocuments(filter),
    ]);
    return ok(
      res,
      rows.map((t) => ({ id: String(t._id), reference: t.reference, status: t.status, name: t.contact?.name, message: t.message.slice(0, 160), orderNumber: t.orderNumber, assignedTo: (t.assignedTo as unknown as { name?: string } | null)?.name ?? null, replies: t.replies.length, lastActivityAt: t.lastActivityAt, createdAt: t.createdAt })),
      200,
      { total, page: query.page, pages: Math.max(1, Math.ceil(total / limit)) },
    );
  }),
);

adminSupportRoutes.get(
  '/tickets/:id',
  canView,
  validate(idParam, 'params'),
  ah(async (req, res) => {
    const t = await SupportTicket.findById(req.params.id).populate('assignedTo', 'name').populate('customer', 'name email').lean();
    if (!t) throw notFound('Support request');
    return ok(res, { ...t, id: String(t._id) });
  }),
);

adminSupportRoutes.post(
  '/tickets/:id/reply',
  canHandle,
  validate(idParam, 'params'),
  validate(z.object({ text: z.string().trim().min(1).max(4000), visibleToCustomer: z.boolean().default(true), status: z.enum(TICKET_STATUSES).optional() })),
  ah(async (req, res) => {
    const t = await SupportTicket.findById(req.params.id);
    if (!t) throw notFound('Support request');
    t.replies.push({ from: 'staff', by: req.user!.id, byName: req.user!.name, text: req.body.text, visibleToCustomer: req.body.visibleToCustomer, at: new Date() } as never);
    t.status = req.body.status ?? (req.body.visibleToCustomer ? 'pending' : t.status);
    t.lastActivityAt = new Date();
    if (!t.assignedTo) t.assignedTo = req.user!.id as never;
    await t.save();
    await audit(req, 'reply', 'support_ticket', t._id, `${t.reference}${req.body.visibleToCustomer ? '' : ' (internal note)'}`);
    return ok(res, { id: String(t._id), status: t.status, replies: t.replies });
  }),
);

adminSupportRoutes.patch(
  '/tickets/:id',
  canHandle,
  validate(idParam, 'params'),
  validate(z.object({ status: z.enum(TICKET_STATUSES).optional(), assignedTo: objectId.nullable().optional() })),
  ah(async (req, res) => {
    const set: Record<string, unknown> = { lastActivityAt: new Date() };
    const unset: Record<string, 1> = {};
    if (req.body.status) set.status = req.body.status;
    if (req.body.assignedTo === null) unset.assignedTo = 1;
    else if (req.body.assignedTo) {
      if (!(await User.exists({ _id: req.body.assignedTo, type: 'staff', active: true }))) throw notFound('Staff member');
      set.assignedTo = req.body.assignedTo;
    }
    const t = await SupportTicket.findByIdAndUpdate(req.params.id, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { new: true }).lean();
    if (!t) throw notFound('Support request');
    await audit(req, 'update', 'support_ticket', t._id, `${t.reference} ${JSON.stringify(req.body)}`);
    return ok(res, { id: String(t._id), status: t.status, assignedTo: t.assignedTo ?? null });
  }),
);

adminSupportRoutes.get(
  '/staff',
  canView,
  ah(async (_req, res) => ok(res, (await User.find({ type: 'staff', active: true }).select('name').sort({ name: 1 }).lean()).map((u) => ({ id: String(u._id), name: u.name })))),
);

// ---- Chatbot settings (behaviour) ----------------------------------------------------------------

const loc = z.object({ ar: z.string().trim().max(500).default(''), en: z.string().trim().max(500).default('') });
const settingsInput = z.object({
  enabled: z.boolean(),
  guestAccess: z.boolean(),
  welcome: loc,
  hours: loc,
  languages: z.array(z.enum(['ar', 'en', 'ur', 'hi'])).min(1),
  channels: z.object({ whatsapp: z.boolean(), email: z.boolean(), tickets: z.boolean() }),
  dailyLimitPerConversation: z.number().int().min(1).max(1000),
  perMinute: z.number().int().min(1).max(60),
});

adminSupportRoutes.get('/settings', requirePermission('settings:write'), ah(async (_req, res) => ok(res, await supportSettings())));

adminSupportRoutes.put(
  '/settings',
  requirePermission('settings:write'),
  validate(settingsInput),
  ah(async (req, res) => {
    const body = req.body as z.infer<typeof settingsInput>;
    const set = Object.fromEntries(Object.entries(body).map(([k, v]) => [`support.${k}`, v]));
    await AiConfig.updateOne({ key: 'ai' }, { $set: set }, { upsert: true });
    await audit(req, 'support_settings', 'ai', 'support', `enabled=${body.enabled} guests=${body.guestAccess}`);
    return ok(res, await supportSettings());
  }),
);
