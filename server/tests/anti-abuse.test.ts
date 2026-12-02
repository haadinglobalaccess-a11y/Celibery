/**
 * Anti-abuse controls (docs/security/ULTIMATE_ANTI_ABUSE_AUDIT.md): sending caps (AB-02), names
 * that cannot carry links into store messages (AB-03), known-device sign-in against targeted
 * lock-outs (AB-09), newsletter double opt-in (AB-10) and scanner-path 404s (AB-08).
 */
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { NewsletterSubscription, Notification, Product } from '../src/models';
import { checkSendingCap, reportCapReached } from '../src/integrations/notifications/limits';
import { looksLikeLinkOrContact, safeName } from '../src/lib/person-name';
import { isProbePath } from '../src/lib/probe-paths';
import { address, client, contact, createCustomer, uid, useDatabase } from './helpers';

useDatabase();

const pid = async (sku: string) => String((await Product.findOne({ sku }).lean())!._id);

describe('AB-03 names cannot carry links into store messages', () => {
  it('refuses links, addresses and long numbers but accepts real names in both languages', () => {
    for (const bad of ['Visit evil.com', 'https://x.example', 'www.bad', 'Ali @ mail', 'Call 0551234567', 'verify at secure-login.co now', '<b>x</b>']) expect(looksLikeLinkOrContact(bad), bad).toBe(true);
    for (const good of ['Mohammed Al-Qahtani', 'محمد بن عبدالله', 'Dr. Sara', "O'Neil", 'Mr.Ali']) expect(looksLikeLinkOrContact(good), good).toBe(false);
  });

  it('defangs stored names before they go into a message', () => {
    expect(safeName('Ahmed')).toBe('Ahmed');
    expect(safeName('Your account is locked visit evil.com')).not.toMatch(/evil|\.com/);
    expect(safeName('x'.repeat(100)).length).toBeLessThanOrEqual(40);
  });

  it('checkout refuses a contact name that is a link', async () => {
    const r = await client().post('/api/checkout').send({ idempotencyKey: uid(), items: [{ productId: await pid('DEMO-AD-30W'), quantity: 1 }], contact: { ...contact, name: 'Verify now at evil.com' }, shippingAddress: address, paymentMethod: 'cod' });
    expect(r.status).toBe(400);
  });
});

describe('AB-02 sending caps', () => {
  it('stops automatic messages to one recipient after the daily cap, but never password resets', async () => {
    const to = `cap-${crypto.randomBytes(3).toString('hex')}@test.local`;
    expect((await checkSendingCap('email', to, 'order.order_placed')).ok).toBe(true);
    await Notification.insertMany(Array.from({ length: 10 }, () => ({ channel: 'email', to, template: 'order.order_placed', status: 'sent' })));
    const c = await checkSendingCap('email', to, 'order.shipped');
    expect(c.ok).toBe(false);
    expect(c.ok === false && c.scope).toBe('recipient_day');
    expect((await checkSendingCap('email', to, 'auth.password_reset')).ok).toBe(true);
    if (!c.ok) await reportCapReached('email', to, 'order.shipped', c);
    expect(await Notification.countDocuments({ to, status: 'skipped', detail: /Sending limit/ })).toBe(1);
  });

  it('counts per channel: a full email quota does not block WhatsApp', async () => {
    const phone = `9665${crypto.randomInt(10_000_000, 99_999_999)}`;
    await Notification.insertMany(Array.from({ length: 10 }, () => ({ channel: 'email', to: phone, template: 'order.order_placed', status: 'sent' })));
    expect((await checkSendingCap('whatsapp', phone, 'order.order_placed')).ok).toBe(true);
  });
});

describe('AB-09 known-device sign-in', () => {
  it('a lock caused by someone else does not keep the owner out, and the owner’s own browser still has its limit', async () => {
    const { c: owner, email: mail } = await createCustomer();
    // The owner's browser has signed in before (the known-device cookie is set on sign-in).
    await owner.post('/api/auth/logout');
    expect((await owner.post('/api/auth/login').send({ email: mail, password: 'Passw0rd!x' })).status).toBe(200);
    await owner.post('/api/auth/logout');

    const attacker = client();
    for (let i = 0; i < 5; i++) await attacker.post('/api/auth/login').send({ email: mail, password: 'wrong-password-1' });
    expect((await attacker.post('/api/auth/login').send({ email: mail, password: 'Passw0rd!x' })).body.error.details.reason).toBe('locked');

    expect((await owner.post('/api/auth/login').send({ email: mail, password: 'Passw0rd!x' })).status).toBe(200);
    await owner.post('/api/auth/logout');
    for (let i = 0; i < 5; i++) await owner.post('/api/auth/login').send({ email: mail, password: 'wrong-password-2' });
    expect((await owner.post('/api/auth/login').send({ email: mail, password: 'Passw0rd!x' })).body.error.details.reason).toBe('locked');
  });
});

describe('AB-10 newsletter double opt-in', () => {
  it('without an email provider it subscribes directly (nothing could be confirmed)', async () => {
    const email = `nl-${crypto.randomBytes(3).toString('hex')}@test.local`;
    const r = await client().post('/api/newsletter').send({ email, lang: 'en' });
    expect(r.status).toBe(201);
    expect((await NewsletterSubscription.findOne({ email }).lean())!.active).toBe(true);
  });

  it('confirms a pending address with its token once, and refuses unknown tokens', async () => {
    const email = `nl-${crypto.randomBytes(3).toString('hex')}@test.local`;
    const token = crypto.randomBytes(24).toString('base64url');
    await NewsletterSubscription.create({ email, active: false, confirmTokenHash: crypto.createHash('sha256').update(token).digest('hex') });
    expect((await client().post('/api/newsletter/confirm').send({ token })).status).toBe(200);
    expect((await NewsletterSubscription.findOne({ email }).lean())!.active).toBe(true);
    expect((await client().post('/api/newsletter/confirm').send({ token })).status).toBe(400);
  });
});

describe('AB-08 scanner paths', () => {
  it('matches scanner paths and never real storefront paths', () => {
    for (const p of ['/.env', '/.env.local', '/.git/config', '/wp-admin', '/wp-login.php', '/index.php', '/backup.sql', '/phpmyadmin/', '/config.yml']) expect(isProbePath(p), p).toBe(true);
    for (const p of ['/', '/en', '/ar/shop', '/en/product/anker-30w', '/assets/index-abc.js', '/sitemap.xml', '/robots.txt', '/llms.txt', '/brand/icons/icon-192.png', '/site.webmanifest', '/admin']) expect(isProbePath(p), p).toBe(false);
  });
});
