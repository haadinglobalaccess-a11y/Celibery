import { expect, test } from '@playwright/test';

/**
 * The product page arrives as HTML and the app then takes over. The main photo must already have the
 * app's place and size (never smaller), or browsers count the app's copy as a new "largest content" and
 * report the page as seconds slower than it is (28 Dec 2026: 7.1 s instead of 2.7 s).
 */
const SHOTS = process.env.FIRST_PAINT_SHOTS_DIR;

test('the product photo of the HTML page has the place and size the app gives it', async ({ browser, baseURL }) => {
  const list = await (await browser.newContext()).request.get(`${baseURL}/api/products?limit=1`);
  const slug = (await list.json()).data[0].slug as string;
  for (const [width, height] of [[412, 823], [800, 1100], [1366, 900]]) {
    for (const lang of ['ar', 'en']) {
      const box = async (javaScriptEnabled: boolean, selector: string) => {
        const context = await browser.newContext({ baseURL, viewport: { width, height }, javaScriptEnabled });
        const page = await context.newPage();
        await page.goto(`/${lang}/p/${slug}`);
        const photo = page.locator(selector).first();
        await expect(photo).toBeVisible();
        const photoBox = (await photo.boundingBox())!;
        const crumbs = (await page.locator('.ssr-crumbs, .cx-pdp .crumbs').first().boundingBox())!;
        const b = { ...photoBox, gap: photoBox.y - (crumbs.y + crumbs.height) };
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/${lang}-${width}-${javaScriptEnabled ? 'app' : 'html'}.png` });
        await context.close();
        return b;
      };
      const html = await box(false, '.ssr-gallery img');
      const app = await box(true, '.cx-pdp .gallery__main');
      const at = `${lang} ${width}px`;
      expect(html.width, at).toBeGreaterThan(app.width);
      expect(html.width - app.width, at).toBeLessThan(4);
      expect(Math.abs(html.x - app.x), at).toBeLessThan(4);
      // Measured from the breadcrumbs: the bars above the header are the store owner's (notice, announcement).
      expect(Math.abs(html.gap - app.gap), at).toBeLessThan(12);
    }
  }
});

test('trust links say where they go, and the support page answers the common questions', async ({ page }) => {
  const slug = (await (await page.request.get('/api/products?limit=1')).json()).data[0].slug as string;
  await page.goto(`/en/p/${slug}`);
  const links = page.getByTestId('product-trust').getByRole('link');
  await expect(links.first()).toBeVisible();
  // The whole benefit is the link: it once was 0px wide, so nobody could click it.
  expect((await links.first().boundingBox())!.width).toBeGreaterThan(100);
  for (const text of await links.allInnerTexts()) expect(text.trim()).toMatch(/^Learn more\s+about \S+/);

  for (const [lang, heading] of [['ar', 'أين طلبي؟'], ['en', 'Where is my order?']]) {
    await page.goto(`/${lang}/support`);
    const topics = page.locator('.cx-info__topics section');
    await expect(topics.first().getByRole('heading', { name: heading })).toBeVisible();
    expect(await topics.count()).toBeGreaterThanOrEqual(3);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/support-${lang}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});
