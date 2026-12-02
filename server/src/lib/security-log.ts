import type { Request } from 'express';
import { logger } from './logger';

/**
 * Structured security events (one JSON line each, `"security": true`), for the host's log drain,
 * alerting and incident investigation. Never include passwords, tokens, codes or cookies — the
 * logger redacts secret-looking keys as a second line of defence (lib/redact.ts).
 *
 * Suggested alerts (CELIBERY_PRODUCTION_SECURITY_CHECKLIST.md): many `auth.login_failed` from one
 * IP, any `auth.account_locked` for staff, `authz.denied` bursts, `webhook.bad_signature`,
 * `mfa.disabled`, `mfa.reset_by_admin`.
 */
export type SecurityEvent =
  | 'auth.login_failed'
  | 'auth.login_success'
  | 'auth.account_locked'
  | 'auth.logout'
  | 'auth.password_reset_requested'
  | 'auth.password_reset'
  | 'auth.password_changed'
  | 'auth.session_rejected'
  | 'auth.reauth_required'
  | 'auth.reauth_success'
  | 'auth.reauth_failed'
  | 'auth.password_check_failed'
  | 'mfa.challenge_failed'
  | 'mfa.challenge_passed'
  | 'mfa.enabled'
  | 'mfa.disabled'
  | 'mfa.recovery_code_used'
  | 'mfa.reset_by_admin'
  | 'mfa.enrollment_required'
  | 'authz.denied'
  | 'rate_limit.exceeded'
  | 'rate_limit.store_unavailable'
  | 'webhook.bad_signature'
  | 'cron.bad_secret'
  | 'metrics.bad_token'
  | 'staff.privilege_blocked'
  | 'support.verify_limited'
  | 'origin.direct_access'
  | 'messaging.cap_reached'
  | 'checkout.cod_burst';

/** Masks the local part of an email address ("ab***@example.com") so logs stay useful but not a customer list. */
export function maskEmail(email: string | undefined | null): string {
  if (!email) return '';
  const [local, domain] = String(email).split('@');
  if (!domain) return '***';
  return `${local.slice(0, 2)}***@${domain}`;
}

export function securityEvent(event: SecurityEvent, req: Request | null, meta: Record<string, unknown> = {}) {
  const level = event.startsWith('auth.login_success') || event === 'auth.logout' || event === 'mfa.challenge_passed' || event === 'auth.reauth_success' || event === 'auth.reauth_required' ? 'info' : 'warn';
  logger[level](`security:${event}`, {
    security: true,
    event,
    ip: req?.ip ?? '',
    method: req?.method,
    path: req?.originalUrl?.split('?')[0],
    ua: String(req?.get?.('user-agent') ?? '').slice(0, 160),
    userId: req?.user?.id,
    ...meta,
  });
  maybeAlert(event, meta);
}

// ---- Owner alerts (lib/alerts.ts; at most one email per type per hour) -----------------------
// Immediate: anything that changes who can get into the admin. Bursts: counted per instance per
// hour (a single bad webhook or wrong password is noise; a stream of them is an attack).
const BURSTS: Partial<Record<SecurityEvent, number>> = { 'webhook.bad_signature': 10, 'cron.bad_secret': 10, 'authz.denied': 30 };
const counts = new Map<string, { n: number; since: number }>();

function maybeAlert(event: SecurityEvent, meta: Record<string, unknown>) {
  if (isTestRun()) return;
  let summary = '';
  if (event === 'auth.account_locked' && meta.accountType === 'staff' && meta.justLocked) summary = 'A staff account was locked after repeated wrong passwords or codes';
  else if (event === 'mfa.disabled' || event === 'mfa.reset_by_admin') summary = `Two-factor authentication was ${event === 'mfa.disabled' ? 'turned off' : 'reset by an administrator'} for a staff account`;
  else if (event === 'checkout.cod_burst') summary = 'Unusually many cash-on-delivery orders in the last hour';
  else {
    const limit = BURSTS[event];
    if (!limit) return;
    const now = Date.now();
    const c = counts.get(event);
    const cur = c && now - c.since < 3_600_000 ? c : { n: 0, since: now };
    cur.n++;
    counts.set(event, cur);
    if (cur.n !== limit) return;
    summary = `${limit} "${event}" events within an hour`;
  }
  const details: Record<string, string | number> = { event };
  for (const k of ['accountType', 'targetUserId', 'provider', 'count', 'threshold']) if (meta[k] != null) details[k] = String(meta[k]);
  void import('./alerts').then((m) => m.alertOwner(event, summary, details)).catch(() => undefined);
}

const isTestRun = () => process.env.NODE_ENV === 'test' && !process.env.ALERTS_IN_TESTS;
