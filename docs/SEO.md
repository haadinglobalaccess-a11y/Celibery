# SEO, AEO and GEO

How the store is made readable for search engines (SEO), answer engines (AEO: featured snippets,
voice, FAQ answers) and generative AI search (GEO: ChatGPT, Perplexity, Gemini, Claude).

## 1. Crawlers get server-rendered pages

The storefront is a React single-page app. Crawlers often do not run JavaScript (AI crawlers and
link-preview bots never do), so they would see an empty page.

- `server/src/modules/seo/bots.ts` recognises search, AI and link-preview crawlers by user agent.
- `server/src/modules/seo/prerender.ts` renders the page for them from the same data the store
  shows: title, meta description, canonical, `hreflang` (ar-SA, en-SA, x-default), Open Graph,
  one H1, the page content, breadcrumbs, header/footer links and schema.org JSON-LD.
- On Vercel only crawlers are routed to it (`vercel.json`: rewrites with a `has` user-agent rule;
  keep its list in sync with `bots.ts`). People get the normal storefront from the CDN.
- Unknown products, categories and pages answer **404** with `noindex` (no soft-404s).
- Private pages (cart, checkout, account, tracking, search) are `noindex`.
- If the database is unavailable the plain storefront is served; the renderer never blocks a visit.
- Responses are cached at the CDN for 10 minutes (`s-maxage=600`), so admin edits reach crawlers
  within 10 minutes.

Structured data per page:

| Page | JSON-LD |
|---|---|
| Every indexable page | Organization (`#organization`) and WebSite, so Offer `seller` and `publisher` references resolve |
| Home | FAQPage (top FAQs; Google no longer shows FAQ rich results, the answers still help AI search). No SearchAction: Google retired the sitelinks search box |
| Shop, category, collection, bundles | CollectionPage + ItemList, BreadcrumbList |
| Product | Product (brand, SKU, model/MPN, images, specs, Offer with SAR price and stock, strikethrough price when a real compare-at price exists, shipping rate and return policy from Settings, rating only from real approved reviews), BreadcrumbList |
| FAQ | FAQPage |
| About / Contact | AboutPage / ContactPage |

Sample (demo) products never get Product/Offer data.

In the app, `client/src/lib/useSeo.ts` keeps the same head tags up to date while people navigate.

### Titles and descriptions

One set of formulas for crawlers and the app: `server/src/modules/seo/copy.ts`, copied byte for byte
to `client/src/lib/seoCopy.ts` (a test fails if they differ; edit one, copy it to the other).

| Page | Title (then ` | CELIBERY`) | Description |
|---|---|---|---|
| Home | `CELIBERY Saudi Arabia – Chargers, Power Banks, Cables & Audio` (no suffix) | Store summary with SAR/VAT |
| Shop | `All Products – Chargers, Power Banks, Cables & Audio` | Category list, SAR incl. VAT |
| Category | Keyword title per seeded category (e.g. `Power Banks & Portable Chargers in Saudi Arabia`, see `docs/seo/SAUDI-KEYWORD-MAPPING.md`), else `<Name> in Saudi Arabia – Shop Online` | Category description, else built from its real products (capacity range, top wattage, connectors, lowest price) |
| Product | `<Name> – Price in Saudi Arabia` (names over 32 characters stand alone) | Short description + price incl. VAT + stock when it fits |
| Collection / campaign | Its title | Its description, else template with product count |

Admin SEO fields (Settings → SEO for the homepage, category and product SEO title/description) always win.
Pages without their own image share `/brand/celibery-logo-480.png` in link previews.

## 2. Sitemap, robots and AI files

- `/sitemap.xml`: every public page in Arabic and English with `hreflang` alternates and
  `x-default`, product images (image sitemap), collections, campaigns and policy pages.
- `/robots.txt`: no page is blocked (private pages carry `noindex`, which crawlers must be able to
  read); the public read API stays crawlable because Google renders the app with it; only
  `/api/admin/`, `/api/me/`, `/api/auth/` are disallowed. AI crawlers follow
  Admin → Settings → SEO → "Allow AI crawlers". API and admin responses send `X-Robots-Tag: noindex`.
- `/sitemap.xml`: becomes a sitemap index with `/sitemap-N.xml` parts above 20,000 pages. Sample
  (demo) products, empty categories/collections and `/collection/bundles` (= `/bundles`) are left out
  and are `noindex`.
- Status codes and addresses (`server/src/modules/seo/route-status.ts`): people get the app page
  with an honest status — 404 (+ `noindex`) for unknown addresses and for products, categories,
  articles, policies, collections and campaigns that do not exist or are off sale; customer pages
  (cart, checkout, account, login…) are 200 with `X-Robots-Tag: noindex`. Trailing slashes and
  capitals in public paths fold into the canonical path in one 301 (`/EN/Shop/` → `/en/shop`).
  Once the domain is live, `CANONICAL_HOST_REDIRECT=true` moves pages on any other host (www twin,
  temporary domain) to `PUBLIC_SITE_URL`. Tests: `server/tests/seo-routing.test.ts`.
- Quality gate: `server/tests/seo-quality.test.ts` crawls every sitemap URL as Googlebot and fails on
  missing/duplicate titles or descriptions, wrong canonical, noindex, H1 count, missing alt text,
  dangling JSON-LD references and internal links that 404.
- `/merchant-feed-ar.xml`, `/merchant-feed-en.xml`: Google Merchant Center product feeds (free listings
  and Shopping) from live prices and stock. Sample products and products without a photo are left out.
  Shipping is set in Merchant Center, not in the feed.
- `/llms.txt`: short store summary for AI assistants.
- `/llms-full.txt`: the full catalogue (names in English and Arabic, link, price incl. VAT,
  availability, SKU/model, specifications) so AI assistants answer with correct, current facts.

## 3. What the store team should do (content wins rankings)

1. **Google Search Console** (verification tag is already in `client/index.html`): submit
   `https://<domain>/sitemap.xml`, then check *Pages* and *Enhancements* (Products, Breadcrumbs, FAQ).
2. **Bing Webmaster Tools**: import from Search Console (also feeds ChatGPT search and Copilot).
3. **Google Business Profile** for CELIBERY International (name, address, phone, hours, photos).
4. Every product: a clear name with model and key spec ("Power Bank 20,000mAh 22.5W CEL20"),
   a 1–2 sentence short description, a full description, specifications and real photos.
5. Category descriptions (Admin → Categories): 2–3 sentences in Arabic and English.
6. Homepage SEO title and description: Admin → Settings → SEO.
7. Publish FAQs (Admin → Website → FAQ): real customer questions answer AEO/GEO queries directly.
8. Collect genuine reviews (Admin → Reviews): ratings show in Google results once approved.
9. Earn links: brand mentions on Saudi tech blogs, marketplaces and social profiles; add the
   social profile URLs in Admin → Settings → Business so they appear as `sameAs`.

Nobody can guarantee a #1 position: rankings depend on competition, content quality, reviews and
links over time. This setup removes the technical barriers so the content can rank.
