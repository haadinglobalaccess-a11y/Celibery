import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/** Analytics and ad pixels: nothing before consent, one purchase per order, no access token sent. */
const creds = () => JSON.parse(fs.readFileSync(path.resolve(__dirname, '.artifacts/admin.json'), 'utf8')) as { email: string; password: string };
const H = { 'X-Requested-With': 'celibery' };
const off = { ga4Id: '', metaPixelId: '', tiktokPixelId: '', snapPixelId: '', askConsent: true, bingVerification: '' };

async function settings(request: APIRequestContext, data: Record<string, unknown>) {
  expect((await request.post('/api/auth/login', { headers: H, data: creds() })).ok()).toBe(true);
  const r = await request.put('/api/admin/settings', { headers: H, data });
  expect(r.ok(), await r.text()).toBe(true);
}
/** Our copy of the tags' queues: the real scripts are replaced by empty ones. */
const queues = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { dataLayer?: ArrayLike<unknown>[]; fbq?: { queue: unknown[][] } };
    return { ga: (w.dataLayer ?? []).map((a) => Array.from(a)) as unknown[][], fb: w.fbq?.queue ?? [] };
  });

test.afterAll(async ({ playwright, baseURL }) => {
  const request = await playwright.request.newContext({ baseURL });
  await settings(request, { tracking: off, commerce: { codEnabled: false } });
  await request.dispose();
});

test('consent, shop events and one purchase', async ({ page, playwright, baseURL }) => {
  const admin = await playwright.request.newContext({ baseURL });
  await settings(admin, { tracking: { ...off, ga4Id: 'G-TEST123456', metaPixelId: '123456789012345' }, commerce: { codEnabled: true, deliveryDaysMin: 2, deliveryDaysMax: 3 } });
  await admin.dispose();
  const tags: string[] = [];
  await page.route(/googletagmanager\.com|facebook\.net/, (r) => {
    tags.push(r.request().url());
    return r.fulfill({ contentType: 'text/javascript', body: '' });
  });
  const blocked: string[] = [];
  page.on('console', (m) => m.type() === 'error' && /Content Security Policy/i.test(m.text()) && blocked.push(m.text()));

  await page.goto('/en/p/demo-usb-c-cable-1m');
  if (await page.locator('.not-found').count()) await page.goto('/en/p/demo-power-bank-10000');
  await expect(page.getByTestId('product-perks')).toContainText('arrives by');
  const bar = page.getByTestId('consent');
  await expect(bar).toBeVisible();
  await page.waitForTimeout(1500);
  expect(tags).toEqual([]);

  await bar.getByRole('button', { name: 'Accept' }).click();
  await expect(bar).toHaveCount(0);
  await expect.poll(() => tags.length).toBe(2);
  await page.getByTestId('add-to-cart').click();
  const events = async () => (await queues(page)).ga.filter((a) => a[0] === 'event').map((a) => a[1]);
  await expect.poll(events).toContain('add_to_cart');
  expect(await events()).toContain('page_view');

  await page.goto('/en/checkout');
  await expect.poll(events).toContain('begin_checkout');
  // Ordered through the API with the bag of this visitor, then opened the way the store links to it.
  const order = await page.evaluate(async () => {
    const h = { 'Content-Type': 'application/json', 'X-Requested-With': 'celibery' };
    const products = (await (await fetch('/api/products?category=cables')).json()) as { data: { _id: string }[] };
    const r = await fetch('/api/checkout', {
      method: 'POST',
      headers: h,
      body: JSON.stringify({
        idempotencyKey: crypto.randomUUID(),
        items: [{ productId: products.data[0]._id, quantity: 1 }],
        contact: { name: 'Test Customer', email: 'm@test.local', phone: '0551234567' },
        shippingAddress: { fullName: 'Test Customer', phone: '0551234567', city: 'Riyadh', district: 'Al Olaya', street: 'King Fahd Road', buildingNumber: '1234', postalCode: '12211', shortAddress: '', notes: '' },
        paymentMethod: 'cod',
        lang: 'en',
        tracking: { consent: true },
      }),
    });
    return ((await r.json()) as { data: { order: { orderNumber: string }; accessToken: string } }).data;
  });
  await page.goto(`/en/checkout/return?order=${order.order.orderNumber}&token=${order.accessToken}`);
  await expect.poll(events).toContain('purchase');
  expect(page.url()).not.toContain('token=');
  const q = await queues(page);
  expect(JSON.stringify(q)).not.toContain(order.accessToken);
  expect(q.fb.find((a) => a[1] === 'Purchase')?.[3]).toEqual({ eventID: order.order.orderNumber });
  await page.reload();
  await expect(page.locator('h1')).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await events()).not.toContain('purchase');
  expect(blocked).toEqual([]);
});

test('declining keeps every tag away, and the footer opens the question again', async ({ page }) => {
  const tags: string[] = [];
  page.on('request', (r) => /googletagmanager|facebook/.test(r.url()) && tags.push(r.url()));
  await page.goto('/en');
  await page.getByTestId('consent').getByRole('button', { name: 'No, thanks' }).click();
  await page.goto('/en/shop');
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('consent')).toHaveCount(0);
  expect(tags).toEqual([]);
  await page.getByRole('button', { name: 'Cookie settings' }).click();
  await expect(page.getByTestId('consent')).toBeVisible();
});
