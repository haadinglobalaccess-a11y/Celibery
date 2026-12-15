import type { Id } from '../../lib/id';
import type { Types } from 'mongoose';
import { logger } from '../../lib/logger';
import { Notification, getSettings, templateOverride } from '../../models';
import { integration } from '../credentials';
import { activeEmail, activeWhatsApp, emailError, sendEmailWith, whatsappMessagesUrl, whatsappTemplateBody, type EmailConfig, type WhatsAppConfig } from './providers';
import { checkSendingCap, reportCapReached } from './limits';
import { safeName } from '../../lib/person-name';
import { orderEmail, passwordResetEmail, staffInviteEmail, whatsappStatusText, type OrderEvent } from './templates';

/**
 * Email (SMTP) and WhatsApp accounts are chosen and configured by the administrator in Admin →
 * Settings → Notifications & reviews (credentials encrypted at rest). The legacy SMTP_* /
 * WHATSAPP_* environment variables are an optional fallback, ignored once the dashboard has settings.
 * When a provider is not configured or is disabled, the attempt is recorded with status
 * "skipped" — the system never reports a message as sent unless the provider accepted it.
 */

/** Synchronous status (the credentials snapshot is refreshed on every API request). */
export const emailConfigured = () => integration('resend').enabled || integration('smtp').enabled;
export const whatsappConfigured = () => integration('whatsapp').enabled;

type Ctx = { template: string; order?: Types.ObjectId | string; user?: Types.ObjectId | string };

/** Sends one email with the given account (SMTP or Resend; administrator-selected sender and reply-to). Throws on failure. */
export async function deliverEmail(account: EmailConfig, to: string, content: { subject: string; html: string; text: string }, opts: { fresh?: boolean } = {}) {
  await sendEmailWith(account, to, content, opts);
}

/** Sends the approved order-update template from the administrator-selected WhatsApp number. Throws on failure. */
export async function deliverWhatsApp(wa: WhatsAppConfig, to: string, lang: 'ar' | 'en', params: string[]) {
  const res = await fetch(whatsappMessagesUrl(wa), {
    method: 'POST',
    headers: { Authorization: `Bearer ${wa.accessToken}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify(whatsappTemplateBody(wa, to, lang, params)),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(`WhatsApp API ${res.status}: ${String(body.error?.message ?? 'request rejected').slice(0, 200)}`);
  }
}

export async function sendEmail(to: string, content: { subject: string; html: string; text: string }, ctx: Ctx) {
  const account = await activeEmail();
  if (!account) {
    await Notification.create({ channel: 'email', to, template: ctx.template, order: ctx.order, user: ctx.user, status: 'skipped', detail: 'Email not configured or disabled' });
    return { status: 'skipped' as const };
  }
  const cap = await checkSendingCap('email', to, ctx.template);
  if (!cap.ok) {
    await reportCapReached('email', to, ctx.template, cap, ctx);
    return { status: 'skipped' as const };
  }
  try {
    await deliverEmail(account, to, content);
    await Notification.create({ channel: 'email', to, template: ctx.template, order: ctx.order, user: ctx.user, status: 'sent' });
    return { status: 'sent' as const };
  } catch (err) {
    const detail = emailError(err, account);
    logger.warn('Email send failed', { template: ctx.template, err: detail });
    await Notification.create({ channel: 'email', to, template: ctx.template, order: ctx.order, user: ctx.user, status: 'failed', detail: detail.slice(0, 300) });
    return { status: 'failed' as const };
  }
}

/** Normalises Saudi numbers to international format without "+" (e.g. 9665XXXXXXXX). */
export function normalizeSaudiPhone(phone: string) {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('966')) return digits;
  if (digits.startsWith('05')) return '966' + digits.slice(1);
  if (digits.startsWith('5') && digits.length === 9) return '966' + digits;
  return digits;
}

/** WhatsApp Business Cloud API — sends an approved template message. */
export async function sendWhatsAppTemplate(phone: string, lang: 'ar' | 'en', params: string[], ctx: Ctx) {
  const to = normalizeSaudiPhone(phone);
  const wa = await activeWhatsApp();
  if (!wa) {
    await Notification.create({ channel: 'whatsapp', to, template: ctx.template, order: ctx.order, status: 'skipped', detail: 'WhatsApp not configured or disabled' });
    return { status: 'skipped' as const };
  }
  const cap = await checkSendingCap('whatsapp', to, ctx.template);
  if (!cap.ok) {
    await reportCapReached('whatsapp', to, ctx.template, cap, ctx);
    return { status: 'skipped' as const };
  }
  try {
    await deliverWhatsApp(wa, to, lang, params);
    await Notification.create({ channel: 'whatsapp', to, template: ctx.template, order: ctx.order, status: 'sent' });
    return { status: 'sent' as const };
  } catch (err) {
    logger.warn('WhatsApp send failed', { err: String(err) });
    await Notification.create({ channel: 'whatsapp', to, template: ctx.template, order: ctx.order, status: 'failed', detail: String(err).slice(0, 300) });
    return { status: 'failed' as const };
  }
}

type NotifiableOrder = {
  _id: Id;
  orderNumber: string;
  lang?: string | null;
  total: number;
  contact: { name: string; email: string; phone: string };
  delivery?: { trackingNumber?: string | null } | null;
};

/** Sends order updates by email and WhatsApp (Q28). Never throws. */
export async function notifyOrder(order: NotifiableOrder, event: OrderEvent, link: string, extra: { returnNumber?: string; refundAmount?: string; note?: string } = {}) {
  try {
    const settings = await getSettings();
    const lang = (order.lang === 'en' ? 'en' : 'ar') as 'ar' | 'en';
    const tasks: Promise<unknown>[] = [];
    // Admin-edited wording (Settings → Notifications → Message templates), defaults otherwise.
    const override = await templateOverride(`order.${event}`);
    // Customer-typed name, made safe to repeat in a store message (no links: AB-03).
    const name = safeName(order.contact.name);
    // "Order received" / "Payment confirmed" emails are replaced by the full order confirmation
    // (order-confirmation.ts) while it is switched on, so the customer gets one email, not two.
    const replacedByConfirmation = (event === 'order_placed' || event === 'payment_confirmed') && settings?.orderNotifications?.confirmationEmail !== false;
    if (settings?.notifications?.emailOrderUpdates !== false && !replacedByConfirmation) {
      const content = orderEmail(lang, event, {
        name,
        orderNumber: order.orderNumber,
        total: order.total,
        trackingNumber: order.delivery?.trackingNumber ?? undefined,
        link,
        ...extra,
      }, override);
      tasks.push(sendEmail(order.contact.email, content, { template: `order.${event}`, order: order._id }));
    }
    if (settings?.notifications?.whatsappOrderUpdates !== false) {
      tasks.push(
        sendWhatsAppTemplate(order.contact.phone, lang, [name, whatsappStatusText(lang, event, order.orderNumber, override, { name, total: order.total, trackingNumber: order.delivery?.trackingNumber ?? undefined, ...extra }), link], {
          template: `order.${event}`,
          order: order._id,
        }),
      );
    }
    await Promise.allSettled(tasks);
  } catch (err) {
    logger.error('notifyOrder failed', { err: String(err) });
  }
}

export async function sendPasswordResetEmail(user: { _id: Id; name: string; email: string; preferredLang?: string | null }, link: string) {
  const lang = user.preferredLang === 'en' ? 'en' : 'ar';
  return sendEmail(user.email, passwordResetEmail(lang, user.name, link, await templateOverride('auth.password_reset')), { template: 'auth.password_reset', user: user._id });
}

export async function sendStaffInviteEmail(user: { _id: Id; name: string; email: string }, link: string) {
  return sendEmail(user.email, staffInviteEmail('en', user.name, link, await templateOverride('staff.invite')), { template: 'staff.invite', user: user._id });
}
