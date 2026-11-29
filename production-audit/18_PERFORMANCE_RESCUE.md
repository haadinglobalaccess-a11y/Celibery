# 18 — Performance Rescue (29 Nov 2026)

Every number below was **measured**, nothing is estimated. Tools used: Playwright driving Microsoft Edge (Chromium), with Chrome DevTools Protocol network and CPU throttling, plus `curl` timings. No new dependencies were added.

**Profiles**
- **Mobile:** Lighthouse-style slow 4G (150 ms RTT, 1.6 Mbps down, 750 kbps up), 4× CPU slowdown, 412×915 at DPR 2.6.
- **Desktop:** unthrottled, 1366×900.

**Runs:** "cold" = empty cache and a new browser context; "warm" = second visit in the same context.

## 1. Baseline on the live site (before any change)
`https://celiberyclient-production.up.railway.app/en`, 2 runs per profile:

| | Mobile cold | Mobile warm | Desktop cold | Desktop warm |
|---|---|---|---|---|
| TTFB | 537–552 ms | 300 ms* | 517–568 ms | 295–312 ms |
| FCP | 2.9–4.2 s | 1.5 s* | 1.6–2.2 s | 0.55 s |
| LCP | 5.9–6.0 s | 2.6 s* | 2.5–3.2 s | 0.55–0.94 s |
| TBT | **1.7–2.2 s** | **1.1–1.6 s** | 0.04–0.11 s | 0.01–0.04 s |
| CLS | 0.014 | 0 | 0 | 0.037 |
| JS / CSS transferred | 125–146 KB / 42–44 KB | cached | 146 / 44 KB | cached |

\* One warm mobile run hit a 4.0 s TTFB: the Railway storefront service waking from sleep.

On 28 Nov a cold visit measured a **6.6 s TTFB** (sleeping service), and the API cache headers were captured. Railway's edge already compresses responses with gzip.

## 2. Bottlenecks found

| # | Bottleneck | Evidence | Type |
|---|---|---|---|
| B1 | Railway services **sleep** when idle (serverless / app sleeping) | TTFB 6.6 s (28 Nov) and 4.0 s (29 Nov), vs 0.3 s when awake | Infrastructure |
| B2 | **App ↔ database round trip ≈ 250 ms**: app and MongoDB Atlas are in different regions | Cached endpoints answer at the network floor (~280 ms); anything touching MongoDB adds ~240–250 ms per round trip | Infrastructure |
| B3 | **Whole homepage laid out at once** on first load (~1,100 elements) although only the hero is on screen | Trace (mobile): Layout 1.4 s, including two passes of 577 ms and 510 ms; text shaping 0.8 s; forced layouts 0.85 s; main-thread "program" time 3.9 s vs JS 1.8 s | Frontend |
| B4 | Hero waits for every section below it to render in the same React commit | Hero in DOM at 916 ms (warm), first content painted at 2.5 s | Frontend |
| B5 | Every `/api/products` request wrote a rate-limit counter to MongoDB, even when the answer came from cache | +240 ms on every cached listing | Backend |
| B6 | Cache "admin version" lookup blocked the first request after each quiet second | `/api/home` spikes of 528 ms and 881 ms vs a 280 ms floor | Backend |
| B7 | Signed-in requests read user then session **sequentially** | 2 database round trips per authenticated request | Backend |
| B8 | `/api/faq` uncached | +450 ms server time | Backend |
| B9 | Homepage waited for `/api/home` on every visit (fixed 28 Nov: device snapshot + early requests) | — | Frontend |

Not bottlenecks (checked):
- **Images:** Cloudinary `f_auto,q_auto`, srcset/sizes in place, 30-day browser cache, below-fold images lazy.
- **Fonts:** `display=swap`, loaded non-blocking.
- **Compression:** gzip at the Railway edge.
- **Bundle:** 127 KB gzip initial JS; admin, checkout, account, etc. are lazy chunks.
- **Hero video/YouTube:** loads after content and does not block first paint. Left unchanged (Admin-controlled, approved).

## 3. Changes made

| Change | Files | Fixes |
|---|---|---|
| `content-visibility: auto` + `contain-intrinsic-size: auto …` on below-the-fold homepage sections and the footer: the browser skips their layout and paint until they near the viewport. No visual change; print shows everything | `client/src/styles/perf.css` (new), `client/src/main.tsx` | B3 |
| Sections below the hero mount after the hero has painted (two frames + idle, ≤ 300 ms). A screen-high spacer keeps the footer below the fold, so nothing on screen moves. Immediate when the URL has a #section hash | `client/src/pages/Home.tsx` | B4 |
| StoreLayout reads `/api/home` through the same device snapshot (the sample-data notice no longer shifts the page) | `client/src/components/StoreLayout.tsx` | CLS |
| Shared search limiter applied only to uncached product queries (text search, id lookups). Cached listings still pass the global limiter | `server/src/modules/catalog/catalog.routes.ts` | B5 |
| User and session read in parallel; checks unchanged, same order | `server/src/middleware/auth.ts` | B7 |
| `/api/faq` served from the public cache (admin FAQ edits clear it) | `server/src/modules/faq/faq.routes.ts` | B8 |

Security and data integrity:
- Checkout still re-reads price and stock from MongoDB.
- No private, cart, payment or admin response is cached.
- The rate limits that protect sign-in, checkout and search are unchanged.

## 4. Before / after (same local server, same data, same profile, 3–4 runs each)

Local server = `e2e/server.ts` (in-memory MongoDB, demo catalogue). Its assets are **not** compressed, so the byte sizes are larger than production; both sides were measured under identical conditions.

| Metric | Before | After |
|---|---|---|
| Mobile cold TBT | 1.80 / 2.40 / 1.98 s | **1.22 / 1.32 / 1.40 s** (−40%) |
| Mobile warm TBT | 1.19 / 1.24 / 1.45 s | **0.38 / 0.38 / 0.40 s** (−70%) |
| Mobile warm FCP | 0.97 / 1.10 / 1.14 s | **0.76 / 0.82 / 0.87 s** |
| Mobile warm: hero in DOM | 916 ms | **511 ms** |
| Mobile warm: first content painted | 2.48 s | **1.20 s** |
| Mobile warm CLS | 0.047 (×4) | **0.000–0.015** |
| Mobile cold CLS | 0.095–0.096 | 0.082–0.095 (demo-only sample banner) |
| Desktop TBT | 22–59 ms | **0–6 ms** |

**LCP caveat.** On the demo catalogue the hero slider advances at ~6 s. Its next slide image becomes a new, larger LCP candidate in some runs of both builds (verified with a DOM timeline). It is the slider working, not a delay.

**Backend (live, before the server changes; 5 requests each over one keep-alive connection; time after connection set-up):**

| Endpoint | min / avg | Server work beyond the ~280 ms network floor |
|---|---|---|
| `/api/health/live` (no DB) | 290 / 373 ms | — |
| `/api/home` | 280 / 454 ms | 0 when cached; +250 ms on version lookup (B6) |
| `/api/products?limit=24` | 526 / 632 ms | ~240 ms (B5) |
| `/api/products?q=charger` | 760 / 986 ms | 470–1000 ms (text search, uncached by design) |
| `/api/faq` | 742 / 820 ms | ~450 ms (B8) |

**Backend after deploy (live, same method):**

| Endpoint | Before min / avg | After min / avg |
|---|---|---|
| `/api/products?limit=24` | 526 / 632 ms | **279** / 487 ms |
| `/api/faq` | 742 / 820 ms | **278** / 541 ms |
| `/api/home` | 280 / 454 ms | 279 / 507 ms |
| `/api/health/live` | 290 / 373 ms | 279 / 294 ms |

The minimums now sit at the network floor. The averages still include occasional +250 ms admin-version lookups (B6, kept for correctness).

**Live site after deploy (same profiles as §1):**

| | Before (live) | After (live) |
|---|---|---|
| Mobile cold TBT | 1.69 / 2.23 s | **1.42 / 1.26 s** |
| Mobile warm TBT | 1.07 / 1.61 s | **0.71 / 0.71 s** |
| Mobile warm FCP | 5.29 s (waking server) / 1.49 s | **1.00 / 0.98 s** |
| Mobile warm LCP | 6.22 s (waking server) / 2.62 s | **1.00 / 0.98 s** |
| Mobile cold FCP / LCP | 4.20 / 5.85 s, 2.88 / 6.05 s | 4.20 / 6.02 s, 2.66 / 4.08 s (network-bound) |
| Desktop warm FCP / LCP (5 runs after) | 0.55 / 0.55–0.94 s | **0.44–0.54 / 0.44–0.96 s** |
| Desktop TBT | 10–111 ms | **0–14 ms** |
| CLS (all) | 0–0.037 | 0–0.037 |

Mobile cold first visits stay network-bound: HTML, 146 KB of JS and the API data over slow 4G with a ~280 ms floor per round trip. See §5.

**B6 deliberately not changed.** I tried answering from a background-refreshed admin version. It broke two existing tests (`tests/scalability.test.ts`) that guarantee an admin change on another instance is visible within ~1 s, so a stale price could be shown for one more request. Change reverted. The ~250 ms cost disappears when the app and the database share a region (limitation 2).

## 5. Remaining limitations (not fixable in code)
1. **Railway sleeping (B1).** First visitor after idle waits 4–7 s. Fix: Railway → each service → Settings → turn **Serverless / App Sleeping off** (both storefront and API). Cost depends on the Railway plan (always-on usage is billed by resource time); check the plan before switching.
2. **App ↔ database distance (B2).** ~250 ms per MongoDB round trip slows every uncached request, sign-in, checkout and admin page. Fix: run the Railway services in the same region as the Atlas cluster (or move the cluster), ideally the region closest to Saudi Arabia that both offer. Requires a redeploy (and, for Atlas, a migration window), so it needs approval.
3. **Distance to visitors.** ~280 ms network floor from the test location. A region near KSA reduces it.
4. **Two-service topology with `vite preview`** (H-03 in the audit) remains. One Node service (`SERVE_CLIENT=1`) would also remove a TLS connection to a second host on first load.
5. **Sub-1-second first visit on slow 4G is not achievable** with a client-rendered React storefront: the HTML, 127 KB of JS and the API data must arrive first. Repeat visits render from the device snapshot. Server-side rendering for people (the crawler prerenderer already exists) would be the next step; it is a larger change.

## 6. Regression results
| Check | Result |
|---|---|
| Typecheck (server, client, api), ESLint | PASS (0 errors, 0 warnings) |
| Server tests for the changed areas (auth, security ×3, security-orders, catalog, FAQ, scalability, checkout, audit-remediation, production-readiness) | 117 passed + 2 failed with the version change → change reverted → scalability/auth/catalog/FAQ **45/45 pass** |
| Full E2E (desktop, mobile, tablet), 146 tests | 138 passed, 6 skipped (intentional), 2 failed: (1) `flagship.spec.ts:114` read `innerText` of a below-the-fold section before it rendered (content-visibility). The test now scrolls it into view like a visitor; 3/3 pass. (2) `full-audit` mobile: a 500 caused by my rebuilding `client/dist` while the crawl ran; re-run of full-audit + journeys on desktop and mobile: 10/10 pass |
| Full server suite after all changes | **52 files, 488/488 passed** |
| Production build | PASS |

## 7. Deployment and rollback
- **Deploy:** merge `feature/premium-polish` into `main` and push. Railway rebuilds both services (about 1–2 min). No environment variables or database changes are needed.
- **Verify:**
  - live CSS contains `content-visibility:auto`;
  - `/api/products?limit=24` answers within ~30 ms of `/api/health/live`;
  - re-run `perf2.cjs` against the live URL.
- **Rollback:** `git revert -m 1 <merge commit>` on `main` and push (Railway redeploys the previous code). Or, in Railway → Deployments, redeploy the previous successful deployment. The changes are independent and can be reverted file by file:
  - `perf.css`: remove its import in `main.tsx`;
  - `Home.tsx`: `useAfterFirstPaint`;
  - `auth.ts`: parallel read;
  - `catalog.routes.ts`: `searchLimitIfUncached`;
  - `faq.routes.ts`: `cached(...)`.

## 8. All pages: cached and prefetched catalogue data (29 Nov 2026, second pass)

**Problem (live, measured).** Every page opened inside the app waited 0.55–1.4 s for its API data, including when coming back to a page seen a moment earlier, because `useApi` and the Shop listing kept nothing.

**Change.**
- `client/src/lib/swr.ts`: an in-memory stale-while-revalidate cache, for public catalogue paths only. Never `/me`, orders, checkout, admin or `/reviews/mine`.
- `useApi` and the Shop listing read through it.
- `client/src/lib/prefetch.ts`: a page's data is requested on link touch, focus or hover, and the shop and category listings shortly after the first page has loaded. Skipped with Data Saver or on 2G.

**Live, in-app navigation, from "go to page" to "content rendered":**

| Page | Mobile before → after (first / again) | Desktop before → after (first / again) |
|---|---|---|
| Shop | 1.44 / 0.89 s → **0.86 / 0.36 s** | 0.92 / 0.59 s → **0.10 / 0.06 s** |
| Category | 0.82 / 1.27 s → **0.30 / 0.24 s** | 0.62 / 0.65 s → **0.04 / 0.04 s** |
| Product | 0.94 / 0.74 s → 2.21* / **0.24 s** | 0.62 / 0.79 s → 0.69 / **0.04 s** |
| FAQ | 0.91 / 0.67 s → 1.27* / **0.10 s** | 0.61 / 0.57 s → 0.56 / **0.02 s** |
| Blog | 1.13 / 0.10 s → 1.27* / **0.09 s** | 1.00 / 0.03 s → 0.84 / **0.02 s** |
| Policy | 0.79 / 0.71 s → 1.07* / **0.09 s** | 0.60 / 0.56 s → 0.56 / **0.02 s** |

\* First visits to product, FAQ, blog and policy pages are not prefetched in this measurement. It navigates programmatically, without the touch or hover that starts the prefetch for a real visitor. The single-run network variance on slow 4G is large.

**Regression.**
- Typecheck and ESLint: clean.
- Full E2E (desktop, mobile, tablet): **140 passed, 0 failed, 6 intentionally skipped**.
