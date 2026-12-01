/**
 * Policy pages v2: live store facts in the text (placeholders), no empty fields or brackets, safe
 * crawler HTML, and the migration that upgrades only untouched first drafts.
 */
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { Page, PageRevision, Settings } from '../src/models';
import { renderPolicyText } from '../src/modules/catalog/policy-vars';
import { policyHtml } from '../src/modules/seo/prerender';
import { LEGACY_DRAFT_NOTES, POLICY_PAGES } from '../src/seed/policies';
import { upgradePolicyPages } from '../src/seed/policy-upgrade';
import { app, useDatabase } from './helpers';

useDatabase();

const get = (slug: string) => request(app).get(`/api/pages/${slug}`);
const resetBusiness = () =>
  Settings.updateOne({ key: 'store' }, { $set: { 'business.crNumber': '', 'business.vatNumber': '', 'business.email': '', 'commerce.returnWindowDays': 7, 'commerce.returnsEnabled': true } });
afterEach(resetBusiness);

describe('placeholders', () => {
  it('fills values, drops lines without a value, and drops a heading left empty', () => {
    const out = renderPolicyText('Intro {{a}}.\n\n## Seller\n- CR: {{cr}}\n\n## Other\nText {{unknown}}\n\n## Last\nKept', { a: 'X', cr: '' });
    expect(out).toBe('Intro X.\n\n## Last\nKept');
  });

  it('every shipped policy uses only known placeholders and no [brackets]', () => {
    const known = new Set(['storeName', 'legalName', 'address', 'crNumber', 'vatNumber', 'email', 'phone', 'whatsapp', 'supportHours', 'website', 'courier', 'deliveryEstimate', 'deliveryCost', 'vatRate', 'returnWindowDays', 'returnWindow', 'warrantyPeriod', 'paymentMethods', 'cashOnDelivery']);
    for (const p of POLICY_PAGES) {
      for (const text of [p.body.ar, p.body.en]) {
        for (const m of text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) expect(known, `${p.slug}: {{${m[1]}}}`).toContain(m[1]);
        expect(text, p.slug).not.toMatch(/\[[^\]]*\](?!\()/); // only Markdown links may use brackets
      }
    }
  });
});

describe('served pages', () => {
  it('a fresh store has all seven policies, including Payment & Security', async () => {
    for (const slug of ['shipping', 'returns', 'refunds', 'warranty', 'privacy', 'terms', 'payment-security']) expect((await get(slug)).status, slug).toBe(200);
  });

  it('the returns policy states the return window the system enforces, in both languages', async () => {
    let r = await get('returns');
    expect(r.body.data.body.en).toContain('within 7 days of delivery');
    expect(r.body.data.body.ar).toContain('خلال 7 أيام');
    await Settings.updateOne({ key: 'store' }, { $set: { 'commerce.returnWindowDays': 30 } });
    r = await get('returns');
    expect(r.body.data.body.en).toContain('within 30 days of delivery');
    expect(r.body.data.body.ar).toContain('خلال 30 يومًا');
    expect(r.body.data.body.en).not.toContain('{{');
  });

  it('the warranty period comes from settings', async () => {
    const r = await get('warranty');
    expect(r.body.data.body.en).toContain('2 years');
    expect(r.body.data.body.ar).toContain('سنتين');
  });

  it('legal identity lines appear only once entered — never empty or as a placeholder', async () => {
    let terms = (await get('terms')).body.data.body.en as string;
    expect(terms).not.toContain('Commercial Registration');
    expect(terms).not.toMatch(/\[[^\]]*\](?!\()|\{\{/); // Markdown links are fine; no [placeholders]
    await Settings.updateOne({ key: 'store' }, { $set: { 'business.crNumber': '1010123456', 'business.vatNumber': '300000000000003', 'business.email': 'care@example.sa' } });
    terms = (await get('terms')).body.data.body.en;
    expect(terms).toContain('Commercial Registration No.: 1010123456');
    expect(terms).toContain('VAT No.: 300000000000003');
    expect(terms).toContain('Email: care@example.sa');
  });

  it('crawlers get the approved policy as semantic HTML with live values', async () => {
    await Page.updateOne({ slug: 'returns' }, { $set: { status: 'approved' } });
    const r = await request(app).get('/en/page/returns').set('User-Agent', 'Mozilla/5.0 (compatible; Googlebot/2.1)');
    expect(r.status).toBe(200);
    expect(r.text).toContain('<h2>Return period</h2>');
    expect(r.text).toContain('within 7 days of delivery');
    expect(r.text).toMatch(/<a href="[^"]*\/en\/page\/refunds">Refund Policy<\/a>/);
    await Page.updateOne({ slug: 'returns' }, { $set: { status: 'draft' } });
  });
});

describe('crawler HTML', () => {
  it('escapes HTML and keeps only safe links', () => {
    const html = policyHtml('## A <b>\n- [ok](/en/page/terms)\n- [bad](javascript:alert(1))\n\n<script>x</script> **b**', 'https://shop.example');
    expect(html).toContain('<h2>A &lt;b&gt;</h2>');
    expect(html).toContain('<a href="https://shop.example/en/page/terms">ok</a>');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<script>');
    expect(html).toContain('<strong>b</strong>');
  });
});

describe('migration', () => {
  it('upgrades untouched first drafts (keeping history) and never touches edited pages', async () => {
    await Page.updateOne({ slug: 'shipping' }, { $set: { body: { ar: `${LEGACY_DRAFT_NOTES[0]} النصوص بين [أقواس]`, en: `${LEGACY_DRAFT_NOTES[1]} Text in [brackets]` }, status: 'draft' } });
    await Page.updateOne({ slug: 'warranty' }, { $set: { body: { ar: 'نص كتبه المسؤول', en: 'Text written by the admin' } } });
    await Page.deleteOne({ slug: 'payment-security' });

    const dry = await upgradePolicyPages({ dry: true });
    expect(dry.upgraded).toEqual(['shipping']);
    expect((await Page.findOne({ slug: 'shipping' }).lean())!.body!.en).toContain('DRAFT');

    const r = await upgradePolicyPages();
    expect(r.upgraded).toEqual(['shipping']);
    expect(r.created).toEqual(['payment-security']);
    const shipping = (await Page.findOne({ slug: 'shipping' }).lean())!;
    expect(shipping.body!.en).toContain('We ship within Saudi Arabia only');
    expect(shipping.status).toBe('draft');
    expect(await PageRevision.countDocuments({ slug: 'shipping', reason: /v2/ })).toBe(1);
    expect((await Page.findOne({ slug: 'warranty' }).lean())!.body!.en).toBe('Text written by the admin');

    expect((await upgradePolicyPages()).upgraded).toEqual([]); // idempotent
  });
});
