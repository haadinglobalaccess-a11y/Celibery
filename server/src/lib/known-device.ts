/**
 * Known-device sign-in (ULTIMATE_ANTI_ABUSE_AUDIT.md AB-09; OWASP "device cookies").
 *
 * The account lock-out (5 wrong passwords → 15 minutes) and the per-account sign-in limit stop
 * password guessing from many IPs, but they also let anyone who knows an address keep its owner —
 * including the store owner — locked out. After a successful sign-in the browser receives a signed,
 * httpOnly cookie bound to that email address. A browser presenting it is judged on its own
 * attempts (5 wrong passwords lock that browser for 15 minutes); it is not blocked by failures that
 * came from elsewhere and its own failures do not lock the account for everyone else.
 *
 * The cookie holds no secret about the account: a short hash of the email, a random id and an HMAC.
 */
import crypto from 'node:crypto';
import type { Options } from 'express-rate-limit';
import type { Request, Response } from 'express';
import { cookieSameSite, env, isProd, jwtSecret } from '../config/env';
import { MongoRateLimitStore } from './rate-limit-store';
import { safeEqual } from './tokens';

export const KNOWN_DEVICE_COOKIE = 'cel_kd';
const MAX_AGE_DAYS = 180;
const MAX_DEVICE_FAILURES = 5;
const WINDOW_MS = 15 * 60_000;

const failures = new MongoRateLimitStore('rl:device-fail');
failures.init({ windowMs: WINDOW_MS } as Options);

const emailTag = (email: string) => crypto.createHash('sha256').update(`kd:${email.trim().toLowerCase()}`).digest('base64url').slice(0, 16);
const sign = (payload: string) => crypto.createHmac('sha256', jwtSecret()).update(`known-device:${payload}`).digest('base64url').slice(0, 32);

/** Gives this browser a known-device cookie for the account it just signed in to. */
export function rememberDevice(res: Response, email: string) {
  const payload = `${emailTag(email)}.${crypto.randomBytes(12).toString('base64url')}`;
  res.cookie(KNOWN_DEVICE_COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    secure: isProd || env.COOKIE_SECURE || cookieSameSite() === 'none',
    sameSite: cookieSameSite(),
    path: '/api/auth',
    maxAge: MAX_AGE_DAYS * 24 * 3600 * 1000,
  });
}

/** The device id when the request carries a valid known-device cookie for `email`; otherwise null. */
export function knownDevice(req: Request, email: unknown): string | null {
  const raw = String(req.cookies?.[KNOWN_DEVICE_COOKIE] ?? '');
  const parts = raw.split('.');
  if (parts.length !== 3 || typeof email !== 'string' || !email) return null;
  const [tag, id, sig] = parts;
  if (!safeEqual(sig, sign(`${tag}.${id}`)) || !safeEqual(tag, emailTag(email))) return null;
  return id;
}

export async function deviceLocked(id: string) {
  return ((await failures.get(id))?.totalHits ?? 0) >= MAX_DEVICE_FAILURES;
}

/** Counts a wrong password from a known device; true when this attempt locked the device. */
export async function recordDeviceFailure(id: string) {
  return (await failures.increment(id)).totalHits === MAX_DEVICE_FAILURES;
}

export async function clearDeviceFailures(id: string) {
  await failures.resetKey(id);
}
