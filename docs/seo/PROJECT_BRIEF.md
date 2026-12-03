# SEO project brief: CELIBERY International

Operating manual: *Complete AI SEO Execution Prompt Book* (September 2026 edition). Phase 0 started 2026-12-03.
Facts marked **(verified)** were observed on that date; **(unknown)** items are open questions for the owner.

| Field | Value |
|---|---|
| Domain | `celibery.international` (verified: `www` 301 to apex, `http` 301 to `https`) |
| Live platform today | **Shopify** storefront, English only (`<html lang="en">`), no hreflang (verified) |
| New platform | This repository: React SPA plus Express API, MongoDB; crawlers get server-rendered HTML (`server/src/modules/seo/prerender.ts`). Deployment target: Hostinger single Node app (`server.js`); Vercel config kept |
| Business model | Ecommerce: chargers, power banks, cables, headphones, car and tech accessories |
| Primary market | Saudi Arabia (SAR, VAT-inclusive prices). Languages: Arabic (default, `/ar`) and English (`/en`) |
| Primary conversion | Completed paid order. Micro-conversions: WhatsApp click, add to cart |
| Live inventory (Shopify) | 40 products, 8 collections, 3 pages, 1 blog (empty), 4 policy pages (see `URL_INVENTORY.csv`) |
| Search Console | Verification tag present in `client/index.html` (unknown: which property and who owns it) |
| Analytics | None connected (PENDING-CLIENT-INFO #30) |
| Physical store / branches | (unknown): decides whether Google Business Profile is eligible |
| Contact facts (NAP) | (unknown): PENDING-CLIENT-INFO #11–17 (CR, VAT, address, WhatsApp, phone, hours) |
| Budget | Free tools only; no spending without explicit approval |
| Approver | Usama M. Usman (BDM), per PENDING-CLIENT-INFO |
| Publishing authority | Code changes stay local until the owner says to push or deploy |

## What matters most right now

The new site is not yet on the domain. The highest-value SEO work is a **clean migration** from
Shopify: every old URL that has rankings or links must 301 to its matching new page, and the
first crawl of the new site must find correct titles, canonicals, sitemap and structured data.
