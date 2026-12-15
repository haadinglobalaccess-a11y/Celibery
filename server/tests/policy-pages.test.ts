/**
 * Policy pages v2: live store facts in the text (placeholders), no empty fields or brackets, safe
 * crawler HTML, and the migration that upgrades only untouched first drafts.
 */
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { Page, PageRevision, Settings } from '../src/models';
import { renderPolicyText } from '../src/modules/catalog/policy-vars';
import { policyHtml } from '../src/modules/seo/prerender';
import { applyPolicyPatches, LEGACY_DRAFT_NOTES, POLICY_PAGES, POLICY_V3_PATCHES } from '../src/seed/policies';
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
    const known = new Set(['storeName', 'legalName', 'address', 'crNumber', 'vatNumber', 'email', 'phone', 'whatsapp', 'supportHours', 'website', 'courier', 'deliveryEstimate', 'deliveryCost', 'vatRate', 'returnWindowDays', 'returnWindow', 'warrantyPeriod', 'paymentMethods', 'cashOnDelivery', 'paymentProviders']);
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

describe('policy text v3 (Saudi market)', () => {
  it('names the payment providers, the 7-day statutory right and the Ministry of Commerce complaint route', async () => {
    const privacy = (await get('privacy')).body.data.body;
    expect(privacy.en).not.toContain('Moyasar and Tabby');
    expect(privacy.en).toMatch(/Licensed payment providers \([^)]+\), to process payments/);
    expect(privacy.en).not.toContain('{{');
    const returns = (await get('returns')).body.data.body;
    expect(returns.en).toContain('never shorter than the 7 days from receipt');
    expect(returns.ar).toContain('نظام التجارة الإلكترونية');
    const terms = (await get('terms')).body.data.body;
    expect(terms.en).toContain('## Complaints');
    expect(terms.en).toContain('1900');
    expect(terms.ar).toContain('## الشكاوى');
  });

  it('patches are idempotent and leave other admin edits alone', () => {
    const p = POLICY_V3_PATCHES.find((x) => x.slug === 'terms' && x.lang === 'en')!;
    const edited = `Admin intro.\n\n${p.find}Saudi law.`;
    const once = applyPolicyPatches('terms', { ar: '', en: edited })!;
    expect(once.en.startsWith('Admin intro.')).toBe(true);
    expect(once.en).toContain('## Complaints');
    expect(applyPolicyPatches('terms', once)).toBeNull();
    expect(applyPolicyPatches('terms', { ar: '', en: 'Fully rewritten by staff.' })).toBeNull();
  });

  it('the migration applies v3 to a v2 draft (history kept) but never to an approved page', async () => {
    const v2 = (slug: string) => {
      const body = { ...POLICY_PAGES.find((x) => x.slug === slug)!.body };
      for (const p of POLICY_V3_PATCHES) if (p.slug === slug) body[p.lang] = body[p.lang].replace(p.replace, p.find);
      return body;
    };
    await Page.updateOne({ slug: 'terms' }, { $set: { body: v2('terms'), status: 'draft' } });
    await Page.updateOne({ slug: 'privacy' }, { $set: { body: v2('privacy'), status: 'approved' } });
    const r = await upgradePolicyPages();
    expect(r.patched).toContain('terms');
    expect(r.approvedNeedsUpdate).toContain('privacy');
    expect((await Page.findOne({ slug: 'terms' }).lean())!.body!.en).toContain('## Complaints');
    expect((await Page.findOne({ slug: 'privacy' }).lean())!.body!.en).toContain('Moyasar and Tabby');
    expect(await PageRevision.countDocuments({ slug: 'terms', reason: /v3/ })).toBe(1);
    await Page.updateOne({ slug: 'privacy' }, { $set: { body: POLICY_PAGES.find((x) => x.slug === 'privacy')!.body, status: 'draft' } });
  });
});

describe('product trust badges', () => {
  it('state the enforced return window and warranty, and hide when switched off', async () => {
    const { truthfulTrust } = await import('../src/modules/catalog/catalog.service');
    const { DEFAULT_PRODUCT_TRUST } = await import('../src/models/Settings');
    const t = truthfulTrust([...DEFAULT_PRODUCT_TRUST], { returnsEnabled: true, returnWindowDays: 14, warrantyEnabled: true, warrantyMonths: 12 });
    expect(t.map((x) => x.title?.en)).toEqual(['1-Year Warranty', '14-Day Return/Refund', '2–3 Days Fast Delivery', 'Customer Support']);
    expect(t[1].title?.ar).toBe('إرجاع واسترداد خلال 14 يومًا');
    const off = truthfulTrust([...DEFAULT_PRODUCT_TRUST], { returnsEnabled: false, warrantyEnabled: false });
    expect(off.map((x) => x.icon)).toEqual(['truck', 'support']);
    const custom = truthfulTrust([{ icon: 'return', title: { en: 'Easy returns', ar: 'إرجاع سهل' } }], { returnWindowDays: 7 });
    expect(custom[0].title?.en).toBe('Easy returns');
  });
});
