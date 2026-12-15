/**
 * Sending caps for automatic customer messages (ULTIMATE_ANTI_ABUSE_AUDIT.md AB-02).
 *
 * Orders, back-in-stock sign-ups and newsletter sign-ups are public actions, and each one makes the
 * store send an email or a WhatsApp message to the address the visitor typed. Without a ceiling a
 * bot could make CELIBERY message thousands of strangers, which gets the sending domain, the
 * WhatsApp number and the hosting account suspended. Three ceilings, counted from the delivery log
 * (Notification) so they hold across instances:
 *   - store-wide per hour and per day, per channel;
 *   - per recipient (email address / phone number) per 24 hours.
 * Exempt: password resets (limited per address in middleware/security.ts), staff invitations and
 * owner alerts. A refused message is never lost silently: it is recorded as "skipped" with the
 * reason, a security event is logged and the owner is alerted (once per hour).
 */
import type { Types } from 'mongoose';
import { env } from '../../config/env';
import { alertOwner } from '../../lib/alerts';
import { securityEvent } from '../../lib/security-log';
import { Notification } from '../../models';

export type Channel = 'email' | 'whatsapp';
export type CapScope = 'store_hour' | 'store_day' | 'recipient_day';
export type CapCheck = { ok: true } | { ok: false; scope: CapScope; reason: string };

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const EXEMPT = /^(auth\.|staff\.|alert\.)/;

const limits = (channel: Channel) =>
  channel === 'email'
    ? { hour: env.MAIL_MAX_PER_HOUR, day: env.MAIL_MAX_PER_DAY, recipient: env.MAIL_MAX_PER_RECIPIENT_DAY }
    : { hour: env.WHATSAPP_MAX_PER_HOUR, day: env.WHATSAPP_MAX_PER_DAY, recipient: env.WHATSAPP_MAX_PER_RECIPIENT_DAY };

/** Whether one more automatic message may go to `to` on `channel` now. */
export async function checkSendingCap(channel: Channel, to: string, template: string): Promise<CapCheck> {
  if (EXEMPT.test(template)) return { ok: true };
  const l = limits(channel);
  const now = Date.now();
  const sent = { channel, status: 'sent' as const, template: { $not: EXEMPT } };
  const [perRecipient, lastHour, lastDay] = await Promise.all([
    Notification.countDocuments({ ...sent, to, createdAt: { $gte: new Date(now - DAY) } }),
    Notification.countDocuments({ ...sent, createdAt: { $gte: new Date(now - HOUR) } }),
    Notification.countDocuments({ ...sent, createdAt: { $gte: new Date(now - DAY) } }),
  ]);
  const name = channel === 'email' ? 'email' : 'WhatsApp';
  if (perRecipient >= l.recipient) return { ok: false, scope: 'recipient_day', reason: `Sending limit reached: this recipient already got ${l.recipient} automatic ${name} messages in 24 hours` };
  if (lastHour >= l.hour) return { ok: false, scope: 'store_hour', reason: `Sending limit reached: ${l.hour} automatic ${name} messages in the last hour` };
  if (lastDay >= l.day) return { ok: false, scope: 'store_day', reason: `Sending limit reached: ${l.day} automatic ${name} messages in the last 24 hours` };
  return { ok: true };
}

/** Records a refused send (log + security event + owner alert). The caller decides retry vs skip. */
export async function reportCapReached(channel: Channel, to: string, template: string, check: Extract<CapCheck, { ok: false }>, ctx: { order?: Types.ObjectId | string; user?: Types.ObjectId | string } = {}) {
  await Notification.create({ channel, to, template, order: ctx.order, user: ctx.user, status: 'skipped', detail: check.reason }).catch(() => undefined);
  securityEvent('messaging.cap_reached', null, { channel, scope: check.scope, template });
  // A single busy recipient is not an incident; store-wide caps are.
  if (check.scope !== 'recipient_day') void alertOwner(`messaging_cap_${channel}`, `Automatic ${channel === 'email' ? 'email' : 'WhatsApp'} sending paused: ${check.reason}`, { channel, scope: check.scope, action: 'Check recent orders and sign-ups for fake entries; raise the limit only if the volume is genuine' });
}
