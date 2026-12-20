import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * AI Store Manager in the Admin Dashboard.
 *  1. Real server: with the assistant switched off the page says so and links to Settings → AI,
 *     where the encrypted provider key cards and the AI settings are shown.
 *  2. UI rendering: the chat, report blocks and confirmation card, with /api/admin/ai answers
 *     fixed in the browser (the AI provider itself runs on the server and is covered by
 *     server/tests/ai.test.ts with real data and permissions).
 */
const creds = () => JSON.parse(fs.readFileSync(path.resolve(__dirname, '.artifacts/admin.json'), 'utf8')) as { email: string; password: string };

async function login(page: Page) {
  const c = creds();
  await page.goto('/admin');
  await page.getByLabel('Email').fill(c.email);
  await page.getByLabel('Password').fill(c.password);
  await page.getByTestId('admin-login').click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('switched off: the page explains it and Settings → AI shows the provider keys', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'AI Store Manager' }).first().click();
  await expect(page.getByRole('heading', { name: /AI Store Manager/ })).toBeVisible();
  await expect(page.getByText('The AI Store Manager is switched off.')).toBeVisible();
  await page.getByRole('link', { name: 'Open Settings → AI' }).click();
  await expect(page.getByRole('heading', { name: 'AI providers', exact: true })).toBeVisible();
  for (const name of ['Google Gemini', 'OpenAI', 'Anthropic Claude', 'OpenRouter', 'Groq', 'Custom OpenAI-compatible API']) {
    await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
  }
  await expect(page.getByText('AI Store Manager enabled')).toBeVisible();
});

test('chat renders report blocks and a confirmation card that applies only on Confirm', async ({ page }) => {
  await login(page);
  await page.route('**/api/admin/ai/status', (r) =>
    r.fulfill({ json: { ok: true, data: { enabled: true, ready: true, primary: 'gemini', fallback: null, canConfigure: true, providers: [{ key: 'gemini', ready: true, model: 'gemini-2.5-flash', health: {} }] } } }),
  );
  await page.route('**/api/admin/ai/conversations*', (r) => r.fulfill({ json: { ok: true, data: [] } }));
  let confirmed = false;
  await page.route('**/api/admin/ai/chat', (r) =>
    r.fulfill({
      json: {
        ok: true,
        data: {
          conversationId: '0123456789abcdef01234567',
          message: {
            id: 'm1',
            role: 'assistant',
            provider: 'gemini',
            at: new Date().toISOString(),
            text: 'Revenue is **up** this month.\n- 12 paid orders\n- Average order value improved',
            blocks: [
              { type: 'kpis', title: 'Sales this month', items: [{ label: 'Net revenue', value: 123456, format: 'sar', delta: 12.5 }, { label: 'Paid orders', value: 12, format: 'int', delta: -5 }] },
              { type: 'line', title: 'Daily revenue (collected)', format: 'sar', series: [{ label: 'Nov', points: [{ x: '2026-11-01', y: 1000 }, { x: '2026-11-02', y: 5000 }, { x: '2026-11-03', y: 3000 }] }] },
              { type: 'bar', title: 'Best-selling products (revenue)', format: 'sar', items: [{ label: 'Charger 65W', value: 90000 }, { label: 'Power bank', value: 30000 }] },
              { type: 'table', title: 'Orders (1 of 1)', link: '/admin/orders', columns: [{ key: 'orderNumber', label: 'Order' }, { key: 'total', label: 'Total', format: 'sar' }], rows: [{ orderNumber: 'CEL-100001', total: 14900 }] },
            ],
            actions: [{ id: 'a1', tool: 'update_product_price', summary: 'Change the price of DEMO-1 from 149.00 SAR to 120.00 SAR', risk: 'write', status: 'pending', result: '', expiresAt: new Date(Date.now() + 600_000).toISOString() }],
          },
        },
      },
    }),
  );
  await page.route('**/api/admin/ai/actions/a1/confirm', (r) => {
    confirmed = true;
    return r.fulfill({ json: { ok: true, data: { id: 'a1', tool: 'update_product_price', summary: 'Change the price of DEMO-1 from 149.00 SAR to 120.00 SAR', risk: 'write', status: 'done', result: 'Price of DEMO-1 is now 120.00 SAR.', expiresAt: new Date(Date.now() + 600_000).toISOString() } } });
  });

  await page.goto('/admin/ai');
  const box = page.getByRole('textbox', { name: /Ask anything about your store/ });
  await expect(box).toBeEnabled();
  await box.fill('How much did we sell this month?');
  await box.press('Enter');

  await expect(page.getByText('How much did we sell this month?')).toBeVisible();
  await expect(page.getByText('Sales this month')).toBeVisible();
  await expect(page.getByText('SAR 1,234.56')).toBeVisible();
  await expect(page.getByText('▲ 12.5%')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Daily revenue (collected)' })).toBeVisible();
  await expect(page.getByText('Charger 65W')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'CEL-100001' })).toBeVisible();
  await expect(page.locator('.ai-text strong', { hasText: 'up' })).toBeVisible();

  await expect(page.getByText('Waiting for your confirmation')).toBeVisible();
  expect(confirmed).toBe(false);
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Price of DEMO-1 is now 120.00 SAR.')).toBeVisible();
  await expect(page.locator('.ai-action__state')).toHaveText('Done');
  expect(confirmed).toBe(true);
});

test('AI providers: a Gemini key in any format is saved masked, tested step by step, and never shown again', async ({ page }) => {
  await login(page);
  await page.goto('/admin/settings?tab=ai');
  const card = page.getByRole('region', { name: 'Google Gemini', exact: true });
  await card.getByRole('button', { name: /Configure|Edit/ }).click();
  // A test value in a non-AIza format: the server must accept it (the old prefix rule refused it).
  const key = 'AQ.Ab8RN6' + 'e2eTestValue'.repeat(4);
  const input = card.getByLabel('Google Gemini API key');
  await input.fill(key);
  await expect(input).toHaveAttribute('type', 'password');
  await card.getByRole('button', { name: 'Show' }).click();
  await expect(input).toHaveAttribute('type', 'text');
  await card.getByLabel('Google Gemini model ID', { exact: true }).fill('gemini-2.5-flash');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card.getByText(/API key — saved: •+/)).toBeVisible();
  await expect(input).toHaveValue('');
  expect(await page.content()).not.toContain(key);
  // The provider itself is not reachable from the test run: the test result is fixed in the browser.
  await page.route('**/api/admin/ai/config/providers/gemini/test', (r) =>
    r.fulfill({
      json: {
        ok: true,
        data: {
          result: { ok: false, model: 'gemini-2.5-flash', latencyMs: null, reply: null, errorKind: 'auth', models: null, steps: [
            { step: 'config', label: 'Configuration', status: 'ok', message: 'Google Gemini, model gemini-2.5-flash' },
            { step: 'auth', label: 'API key', status: 'failed', message: 'The provider rejected the API key (invalid, expired or revoked).', ms: 120 },
          ] },
          provider: null,
        },
      },
    }),
  );
  await page.route('**/api/admin/ai/config/providers', (r) => r.continue());
  await card.getByRole('button', { name: 'Test connection' }).click();
  await expect(card.getByText('Connection test failed')).toBeVisible();
  await expect(card.getByText('The provider rejected the API key (invalid, expired or revoked).')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Enable' })).toBeDisabled();
});
