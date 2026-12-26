import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Storefront AI Customer Support chat (UI). The chatbot is switched on through the public settings
 * response (and the copy of it inside the page) and /api/support-ai/* answers are fixed in the browser; the server side (real catalogue
 * and order data, verification, isolation from the admin assistant, tickets) is covered by
 * server/tests/support-ai.test.ts.
 */
const supportChat = (over: Record<string, unknown> = {}) => ({
  enabled: true,
  guestAccess: true,
  welcome: { ar: 'أهلًا بك في سيليبري', en: 'Welcome to CELIBERY support' },
  hours: { ar: 'الأحد–الخميس ٩–٥', en: 'Sun–Thu 9:00–17:00' },
  languages: ['ar', 'en'],
  channels: { whatsapp: false, email: false, tickets: true },
  ...over,
});

async function enableChat(page: Page, over: Record<string, unknown> = {}) {
  await page.route('**/api/settings/public', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.data.supportChat = supportChat(over);
    await route.fulfill({ response: res, json: body });
  });
  // The page carries the same settings (server/src/modules/seo/page-data.ts).
  await page.route(
    (url) => /^\/(ar|en)(\/|$)/.test(url.pathname),
    async (route) => {
      if (route.request().resourceType() !== 'document') return route.fallback();
      const res = await route.fetch();
      const html = (await res.text()).replace(/(<script type="application\/json" id="celibery-page-data">)(.*?)(<\/script>)/s, (_all, open: string, json: string, close: string) => {
        const answers = JSON.parse(json);
        answers['/api/settings/public'].data.supportChat = supportChat(over);
        return open + JSON.stringify(answers).replace(/</g, '\\u003c') + close;
      });
      await route.fulfill({ response: res, body: html });
    },
  );
}

const reply = (text: string, blocks: unknown[] = []) => ({ ok: true, data: { token: 'tok_' + 'a'.repeat(30), conversationId: '0123456789abcdef01234567', message: { id: 'abcdefabcdefabcdefabcdef', role: 'assistant', text, blocks } } });

test('guest asks for a product, sees real-looking cards, rates the answer and opens a support request', async ({ page }) => {
  await enableChat(page);
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/support-ai/chat', async (r) => {
    sent.push(r.request().postDataJSON());
    await r.fulfill({
      json: reply('Here are two **fast chargers** that suit your phone.', [
        { type: 'products', items: [{ slug: 'demo-charger-30w', name: 'USB-C Charger 30W', image: '', price: 7900, compareAt: 9900, available: true, lowStock: false, url: '/en/p/demo-charger-30w', highlights: [] }, { slug: 'demo-cable', name: 'Braided Cable', image: '', price: 3900, compareAt: null, available: false, lowStock: false, url: '/en/p/demo-cable', highlights: [] }] },
        { type: 'escalation', whatsapp: null, email: null, tickets: true, hours: 'Sun–Thu 9:00–17:00', reason: '' },
      ]),
    });
  });
  let rating = '';
  await page.route('**/api/support-ai/feedback', async (r) => {
    rating = r.request().postDataJSON().rating;
    await r.fulfill({ json: { ok: true, data: { rating } } });
  });
  let ticket: Record<string, unknown> = {};
  await page.route('**/api/support-ai/tickets', async (r) => {
    ticket = r.request().postDataJSON();
    await r.fulfill({ status: 201, json: { ok: true, data: { reference: 'SUP-100001', accessToken: 'x'.repeat(40), status: 'open', url: '/en/support/ticket?ref=SUP-100001&token=' + 'x'.repeat(40) } } });
  });

  await page.goto('/en');
  await page.getByRole('button', { name: 'AI customer support' }).click();
  const panel = page.getByRole('dialog', { name: 'CELIBERY Assistant' });
  await expect(panel.getByText('Welcome to CELIBERY support')).toBeVisible();
  await panel.getByRole('button', { name: 'Continue as guest' }).click();
  await panel.getByRole('textbox', { name: /Ask about products/ }).fill('I need a charger for my iPhone');
  await panel.getByRole('button', { name: 'Send', exact: true }).click();

  await expect(panel.getByText('fast chargers')).toBeVisible();
  const card = panel.getByRole('link', { name: /USB-C Charger 30W/ });
  await expect(card).toHaveAttribute('href', '/en/p/demo-charger-30w');
  await expect(card).toContainText('In stock');
  await expect(card).toContainText(/79/);
  await expect(panel.getByRole('link', { name: /Braided Cable/ })).toContainText('Out of stock');
  // Only the message and language are sent — never a customer id.
  expect(sent[0]).toEqual({ message: 'I need a charger for my iPhone', lang: 'en' });

  await panel.getByRole('button', { name: 'Helpful', exact: true }).click();
  await expect.poll(() => rating).toBe('up');

  await panel.getByRole('button', { name: 'Send a support request' }).click();
  await panel.getByLabel('Email').fill('guest@example.com');
  await panel.getByLabel('How can we help?').fill('Which charger is best for an iPad?');
  await panel.getByRole('button', { name: 'Send', exact: true }).first().click();
  await expect(panel.getByText('SUP-100001')).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Follow my request' })).toHaveAttribute('href', /\/en\/support\/ticket\?ref=SUP-100001/);
  expect(ticket).toMatchObject({ email: 'guest@example.com', lang: 'en', token: 'tok_' + 'a'.repeat(30) });

  // The conversation continues with its token on the next turn.
  await panel.getByRole('textbox', { name: /Ask about products/ }).fill('thanks');
  await panel.getByRole('textbox', { name: /Ask about products/ }).press('Enter');
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ token: 'tok_' + 'a'.repeat(30), message: 'thanks' });
});

test('Arabic: right-to-left panel that fits the screen; guests are asked to sign in when guest chat is off', async ({ page }) => {
  await enableChat(page, { guestAccess: false });
  await page.goto('/ar');
  await page.getByRole('button', { name: /المساعد الذكي/ }).click();
  const panel = page.getByRole('dialog', { name: 'مساعد سيليبري' });
  await expect(panel).toHaveAttribute('dir', 'rtl');
  await expect(panel.getByText('أهلًا بك في سيليبري')).toBeVisible();
  await expect(panel.getByText('يرجى تسجيل الدخول للتحدث مع المساعد.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'المتابعة كزائر' })).toHaveCount(0);
  await expect(panel.getByRole('link', { name: 'سجّل الدخول لعرض طلباتك' })).toHaveAttribute('href', /^\/ar\/login\?next=/);
  const box = (await panel.boundingBox())!;
  const vw = page.viewportSize()!.width;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vw + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await panel.getByRole('button', { name: 'إغلاق' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('button', { name: /المساعد الذكي/ })).toBeVisible();
});

test('switched off: no chat launcher on the storefront', async ({ page }) => {
  await page.goto('/en');
  await expect(page.getByRole('heading').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'AI customer support' })).toHaveCount(0);
});

test('admin: Customer Support page and the separate provider settings for the storefront assistant', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'admin checks run on desktop');
  const c = JSON.parse(fs.readFileSync(path.resolve(__dirname, '.artifacts/admin.json'), 'utf8')) as { email: string; password: string };
  await page.goto('/admin');
  await page.getByLabel('Email').fill(c.email);
  await page.getByLabel('Password').fill(c.password);
  await page.getByTestId('admin-login').click();
  await page.getByRole('link', { name: 'Customer Support' }).first().click();
  await expect(page.getByRole('heading', { name: 'Customer Support' })).toBeVisible();
  await expect(page.getByText('AI conversations (30 days)')).toBeVisible();
  await page.getByRole('tab', { name: 'Support requests' }).click();
  await expect(page.getByText('No support requests').or(page.getByRole('columnheader', { name: 'Reference' }))).toBeVisible();
  await page.getByRole('tab', { name: 'Chatbot settings' }).click();
  await expect(page.getByText('Show the AI support chat on the storefront')).toBeVisible();
  await expect(page.getByText('Allow guests (not signed in)')).toBeVisible();
  await page.getByRole('link', { name: 'AI provider & keys' }).click();
  await expect(page.getByRole('heading', { name: 'Customer Support assistant (storefront)' })).toBeVisible();
  await expect(page.getByLabel('Gemini model')).toBeVisible();
});
