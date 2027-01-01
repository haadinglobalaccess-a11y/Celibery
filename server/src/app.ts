import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import { isProbePath } from './lib/probe-paths';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { corsOrigins, env, isProd } from './config/env';
import { API_CSP, MEDIA_CSP, buildCsp, dsnOrigin } from './lib/csp';
import { integrationsMiddleware } from './integrations/credentials';
import { localDir, uploadOrigin } from './integrations/storage';
import { forbidden } from './lib/errors';
import { databaseReady } from './db/connect';
import { runMaintenanceJob, runReservationJob } from './jobs';
import { ah, ok } from './lib/http';
import { safeEqual } from './lib/tokens';
import { loadUser } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/error';
import { apiLimiter, csrfGuard, rejectOperatorKeys } from './middleware/security';
import { securityEvent } from './lib/security-log';
import { accountRoutes } from './modules/account/account.routes';
import { adminRoutes } from './modules/admin';
import { authRoutes } from './modules/auth/auth.routes';
import { llms, llmsFull, robots, sitemap, sitemapPart } from './modules/catalog/catalog.controller';
import { legacyRedirects, removedProductRedirects } from './modules/seo/legacy-redirects';
import { merchantFeed } from './modules/seo/merchant-feed';
import { prerender } from './modules/seo/prerender';
import { PRIVATE_PATH, normalizePath, spaStatus } from './modules/seo/route-status';
import { homeShell } from './modules/seo/hero-preload';
import { catalogRoutes } from './modules/catalog/catalog.routes';
import { blogRoutes } from './modules/blog/blog.routes';
import { currencyRoutes } from './modules/currency/currency.routes';
import { publicHomeVideoRoutes } from './modules/home-videos/home-video.routes';
import { publicRestockRoutes } from './modules/restock/restock.routes';
import { publicReviewRoutes } from './modules/reviews/review.routes';
import { orderRoutes } from './modules/orders/order.routes';
import { draftRoutes } from './modules/checkout-drafts/draft.routes';
import { paymentRoutes } from './modules/payments/payment.routes';
import { supportRoutes } from './modules/support-ai/support.routes';
import { metricsSnapshot, requestMetrics } from './lib/metrics';
import { requestContext } from './lib/request-context';
import { bumpPublicCacheVersion } from './lib/public-cache';
import { crawlerVisits } from './modules/seo/crawler-visits';
import { indexNowKey } from './modules/seo/indexnow';
import { databaseGate } from './middleware/db-gate';
import type { NextFunction, Request, Response } from 'express';

/**
 * Any successful admin change (product, price, banner, settings, FAQ…) invalidates the public
 * cache on every instance BEFORE the success response is sent, so the storefront never shows the
 * previous version after the admin's save completes (lib/public-cache.ts).
 */
function invalidatePublicCacheOnAdminWrite(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  let bumped = false;
  const json = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode >= 400) return json(body);
    bumped = true;
    void bumpPublicCacheVersion().finally(() => json(body));
    return res;
  }) as Response['json'];
  // Responses that do not go through res.json (e.g. res.send / redirects): bump afterwards.
  res.on('finish', () => {
    if (!bumped && res.statusCode < 400) void bumpPublicCacheVersion();
  });
  next();
}

export function createApp(opts: { serveClient?: string } = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(requestContext);
  app.use(requestMetrics);
  // Exactly the number of proxies in front of the app (TRUST_PROXY_HOPS): req.ip is then the real
  // client address and a forged X-Forwarded-For cannot dodge per-IP rate limits.
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(crawlerVisits);

  // Origin protection (ORIGIN_SHARED_SECRET): only traffic that came through the CDN/WAF is served.
  // Health checks stay open for the host's own probes; they reveal nothing.
  if (env.ORIGIN_SHARED_SECRET) {
    const expected = env.ORIGIN_SHARED_SECRET;
    app.use((req, res, next) => {
      if (req.path === '/api/health' || req.path === '/api/health/live') return next();
      if (safeEqual(req.get('x-origin-auth') ?? '', expected)) return next();
      securityEvent('origin.direct_access', req);
      res.status(403).json({ ok: false, error: { code: 'FORBIDDEN', message: 'Forbidden' } });
    });
  }

  // Content-Security-Policy (lib/csp.ts — the same policy is written into index.html at build time
  // and sent by Vercel for the static site). JSON API responses get an even stricter policy.
  const cspOptions = {
    connectSrc: [uploadOrigin(), dsnOrigin(process.env.VITE_SENTRY_DSN), env.CSP_CONNECT_SRC],
    reportUri: env.CSP_REPORT_URI || undefined,
    upgradeInsecureRequests: isProd,
  };
  const siteCsp = buildCsp({ ...cspOptions, tracking: true });
  const adminCsp = buildCsp(cspOptions); // no measurement tags where customer data is managed
  app.use(
    helmet({
      contentSecurityPolicy: false, // set below: one policy for pages, a stricter one for the API
      crossOriginResourcePolicy: { policy: 'same-site' },
      strictTransportSecurity: isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );
  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', req.path.startsWith('/api/') ? API_CSP : /^\/admin(\/|$)/i.test(req.path) ? adminCsp : siteCsp);
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self)');
    next();
  });
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || corsOrigins.includes(origin)),
      credentials: true,
      allowedHeaders: ['Content-Type', 'X-Requested-With', 'X-Celibery-Webhook-Secret', 'Authorization'],
      // Browsers may reuse a preflight answer for 2 hours (Chrome's cap) instead of 5 seconds, so
      // cart/checkout POSTs to a cross-origin API stop paying an extra round trip each time.
      maxAge: 7200,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  // Session, order and admin responses must never be cached by shared intermediaries.
  app.use('/api', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

  // Uploaded media on local disk (development / single server with a persistent disk only).
  // Served as inert files: no script execution, no MIME sniffing, sandboxed.
  if (env.MEDIA_STORAGE === 'local') {
    app.use(
      '/media',
      express.static(path.join(localDir(), 'media'), {
        index: false,
        dotfiles: 'deny',
        fallthrough: false,
        maxAge: '365d',
        immutable: true,
        setHeaders: (res) => {
          res.setHeader('Content-Security-Policy', MEDIA_CSP);
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
        },
      }),
    );
  }
  app.use(cookieParser());

  // Readiness (load balancers / deploy health checks): 503 while the database is unreachable.
  app.get('/api/health', (_req, res) => ok(res, { status: databaseReady() ? 'ok' : 'unavailable', time: new Date().toISOString() }, databaseReady() ? 200 : 503));
  // Liveness: the process is up and serving, whatever the database state (restart only if this fails).
  app.get('/api/health/live', (_req, res) => ok(res, { status: 'ok' }));
  // Operational metrics for monitoring/alerting. Disabled (404) unless METRICS_TOKEN is set.
  app.get('/api/health/metrics', (req, res, next) => {
    if (!env.METRICS_TOKEN) return next();
    if (!safeEqual(req.get('authorization') ?? '', `Bearer ${env.METRICS_TOKEN}`)) {
      securityEvent('metrics.bad_token', req);
      return next(forbidden());
    }
    return ok(res, metricsSnapshot());
  });
  // API responses and the admin app are never search results (robots.txt lets crawlers fetch the
  // public API, which Google needs to render the storefront).
  app.use((req, res, next) => {
    if (/^\/(api|admin)(\/|$)/.test(req.path)) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });
  // Once the domain is live (CANONICAL_HOST_REDIRECT=true): pages asked for on any other host name
  // (www twin, the hosting provider's temporary domain) move permanently to PUBLIC_SITE_URL.
  // The API is left alone (payment webhooks and health checks may use another host).
  if (env.CANONICAL_HOST_REDIRECT) {
    const site = new URL(env.PUBLIC_SITE_URL);
    app.use((req, res, next) => {
      if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/api/') || req.hostname === site.hostname) return next();
      return res.redirect(301, `${site.origin}${req.originalUrl}`);
    });
  }
  // One address per page, in a single redirect: no trailing slash, public paths in lower case
  // (/EN/Shop/ → /en/shop; query string kept). See modules/seo/route-status.ts.
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const to = normalizePath(req.path);
    return to ? res.redirect(301, to + req.originalUrl.slice(req.path.length)) : next();
  });
  app.get('/sitemap.xml', databaseGate, ah(sitemap));
  app.get('/sitemap-:n(\\d+).xml', databaseGate, ah(sitemapPart));
  app.get('/merchant-feed-:lang(ar|en).xml', databaseGate, ah(merchantFeed));
  app.get('/robots.txt', databaseGate, ah(robots));
  app.get(`/${indexNowKey()}.txt`, (_req, res) => res.type('text/plain').send(indexNowKey()));
  app.get('/llms.txt', databaseGate, ah(llms));
  app.get('/llms-full.txt', databaseGate, ah(llmsFull));

  // databaseGate first: during a database outage requests fail fast (or serve cached public pages).
  app.use('/api', databaseGate, apiLimiter, csrfGuard, rejectOperatorKeys, integrationsMiddleware, loadUser);

  // Scheduled job (Vercel Cron sends Authorization: Bearer <CRON_SECRET>).
  app.get(
    '/api/cron/release-reservations',
    ah(async (req, res) => {
      const auth = req.get('authorization') ?? '';
      if (!env.CRON_SECRET || !safeEqual(auth, `Bearer ${env.CRON_SECRET}`)) {
        securityEvent('cron.bad_secret', req);
        throw forbidden();
      }
      return ok(res, await runReservationJob());
    }),
  );
  // Refunds whose gateway outcome was uncertain, and abandoned media uploads.
  app.get(
    '/api/cron/maintenance',
    ah(async (req, res) => {
      const auth = req.get('authorization') ?? '';
      if (!env.CRON_SECRET || !safeEqual(auth, `Bearer ${env.CRON_SECRET}`)) {
        securityEvent('cron.bad_secret', req);
        throw forbidden();
      }
      return ok(res, await runMaintenanceJob());
    }),
  );

  app.use('/api/auth', authRoutes);
  app.use('/api', paymentRoutes);
  app.use('/api', publicReviewRoutes);
  app.use('/api', catalogRoutes);
  app.use('/api', blogRoutes);
  app.use('/api', currencyRoutes);
  app.use('/api', publicHomeVideoRoutes);
  app.use('/api', publicRestockRoutes);
  app.use('/api', draftRoutes);
  app.use('/api', orderRoutes);
  // Storefront Customer Support assistant (public; separate from the admin assistant under /api/admin/ai).
  app.use('/api', supportRoutes);
  app.use('/api/me', accountRoutes);
  app.use('/api/admin', invalidatePublicCacheOnAdminWrite, adminRoutes);
  app.use('/api', notFoundHandler);

  // Old Shopify URLs (/products/…, /collections/…, /pages/…, /policies/…, /blogs/…): permanent 301 to
  // the matching new page, or a real 404 when there is none (modules/seo/legacy-redirects.ts).
  const clientDir = opts.serveClient && fs.existsSync(opts.serveClient) ? opts.serveClient : undefined;
  app.get(/^\/(products|collections|pages|policies|blogs|search|cart|account)(\/.*)?$/i, legacyRedirects(clientDir));

  // A product page whose product is no longer sold: 301 to the same model or its category.
  app.get(/^\/(ar|en)\/p\/[^/]+\/?$/, removedProductRedirects());

  // Crawlers (search, AI assistants, link previews) get server-rendered pages (modules/seo/prerender.ts).
  // On Vercel only crawlers are routed here; on a single server people fall through to the storefront.
  // No databaseGate here: people must always get the storefront; the renderer falls back by itself.
  app.get(['/', /^\/(ar|en)(\/.*)?$/], prerender(opts.serveClient && fs.existsSync(opts.serveClient) ? opts.serveClient : undefined));

  // Optional: serve the built storefront (single-server deployments and E2E tests).
  if (opts.serveClient && fs.existsSync(opts.serveClient)) {
    const dir = opts.serveClient;
    // Scanner paths (/.env, /wp-admin, *.php …) get a real 404, never the app page (lib/probe-paths.ts).
    app.use((req, res, next) => (isProbePath(req.path) ? res.status(404).type('text/plain').send('Not found') : next()));
    // Hashed bundles (/assets/*) never change: cache for a year. index.html and unhashed files are
    // revalidated, so a deploy is picked up at once (a cached index.html could reference bundles that
    // a new deploy removed).
    app.use(
      express.static(dir, {
        index: false,
        setHeaders: (res, file) => {
          res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache');
        },
      }),
    );
    // The app page for every other address, with an honest status line: 404 when the address or the
    // product/category/article behind it does not exist (the app then shows its not-found page), so
    // removed and mistyped URLs are never "soft 404s". Customer pages are served but never indexed.
    app.get(
      '*',
      ah(async (req, res) => {
        const m = /^\/(ar|en)(\/.*)?$/.exec(req.path);
        const rest = m?.[2] ?? '';
        const status = m ? await spaStatus(rest) : /^\/(faq|admin(\/.*)?)?$/.test(req.path) ? 200 : 404;
        if (status !== 200 || (m && PRIVATE_PATH.test(rest))) res.setHeader('X-Robots-Tag', 'noindex, follow');
        // Homepage: name its first hero image in the page itself, so it downloads with the scripts
        // instead of after them (modules/seo/hero-preload.ts).
        if (status === 200 && (req.path === '/' || (m && /^\/?$/.test(rest)))) {
          const html = await homeShell(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), m?.[1] === 'en' ? 'en' : 'ar');
          res.setHeader('Cache-Control', 'no-cache');
          return res.status(200).type('html').send(html);
        }
        res.status(status).sendFile(path.join(dir, 'index.html'));
      }),
    );
  }

  app.use(errorHandler);
  return app;
}
