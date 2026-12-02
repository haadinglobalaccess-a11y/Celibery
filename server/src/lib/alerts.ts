/**
 * Owner alerts for security and abuse incidents (INCIDENT_RESPONSE_PLAN.md). One short email per
 * alert type per hour at most — shared between instances through the Notification log — sent to
 * ALERT_EMAIL, or the store email in Admin → Settings → Store information. Never throws and never
 * includes secrets, passwords or customer contact details: only counts, types and where to look.
 */
import { env } from '../config/env';
import { logger } from './logger';

const ONE_HOUR = 60 * 60_000;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function alertOwner(type: string, summary: string, details: Record<string, string | number | boolean | undefined> = {}) {
  try {
    const { Notification, getSettings } = await import('../models');
    const template = `alert.${type}`;
    if (await Notification.exists({ template, createdAt: { $gte: new Date(Date.now() - ONE_HOUR) } })) return 'deduplicated';
    const to = env.ALERT_EMAIL || String((await getSettings())?.business?.email ?? '').trim();
    const { activeEmail } = await import('../integrations/notifications/providers');
    const { deliverEmail } = await import('../integrations/notifications');
    const account = to ? await activeEmail() : null;
    if (!to || !account) {
      await Notification.create({ channel: 'email', to: to || '-', template, status: 'skipped', detail: to ? 'Email is not configured' : 'No alert address (ALERT_EMAIL or the store email)' });
      logger.warn('owner_alert_not_sent', { type, summary });
      return 'skipped';
    }
    const lines = Object.entries(details).filter(([, v]) => v !== undefined && v !== '');
    const text = `CELIBERY security alert: ${summary}\n\n${lines.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nSee docs/security/INCIDENT_RESPONSE_PLAN.md. Further alerts of this type are held for one hour.`;
    const html = `<p><strong>CELIBERY security alert</strong></p><p>${esc(summary)}</p>${lines.length ? `<ul>${lines.map(([k, v]) => `<li>${esc(k)}: ${esc(String(v))}</li>`).join('')}</ul>` : ''}<p>See docs/security/INCIDENT_RESPONSE_PLAN.md. Further alerts of this type are held for one hour.</p>`;
    await deliverEmail(account, to, { subject: `[CELIBERY alert] ${summary}`.slice(0, 150), html, text });
    await Notification.create({ channel: 'email', to, template, status: 'sent' });
    logger.warn('owner_alert_sent', { type, summary });
    return 'sent';
  } catch (err) {
    logger.error('owner_alert_failed', { type, err: String((err as Error)?.message ?? err).slice(0, 200) });
    return 'failed';
  }
}
