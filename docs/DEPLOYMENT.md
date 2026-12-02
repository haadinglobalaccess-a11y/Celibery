# Deployment (GitHub → Vercel + MongoDB Atlas)

The repository deploys as **one Vercel project**: the React storefront/admin is served as static files and every `/api/*` request runs the same Express app as a Vercel serverless function (`api/index.ts`).

## 1. Database — MongoDB Atlas

1. Create an Atlas project and cluster. A **replica set is required** (all Atlas tiers are) — order creation, stock and discount updates run in transactions.
2. Region: choose per Q33 (data-residency approval pending). Atlas offers Middle East regions (e.g. Bahrain / Dammam on AWS/GCP) — confirm with CELIBERY's legal advisor.
3. Create a database user with readWrite on the `celibery` database only.
4. Network access: allow Vercel (Atlas "Allow access from anywhere" with a strong password, or Vercel's static IPs on paid plans).
5. Copy the connection string → `MONGODB_URI`.

## 2. Vercel project

1. Push this repository to GitHub (Q: CELIBERY's organisation).
2. Vercel → **Add New Project** → import the repo. Framework preset: **Other**. Root directory: repository root. `vercel.json` sets:
   - install `npm install`, build `npm run build:vercel`, output `client/dist`
   - `/api/*` and `/sitemap.xml` → `api/index.ts`; everything else → SPA `index.html`
   - Cron `*/15 * * * *` → `/api/cron/release-reservations`
3. Environment variables (Production **and** Preview), see `.env.example`:

| Variable | Required | Value |
|---|---|---|
| `NODE_ENV` | ✔ | `production` |
| `PUBLIC_SITE_URL` | ✔ | `https://celibery.international` (no trailing slash) |
| `CORS_ORIGINS` | ✔ | `https://celibery.international,https://www.celibery.international` |
| `MONGODB_URI`, `MONGODB_DB_NAME` | ✔ | from Atlas / `celibery` |
| `JWT_SECRET` | ✔ | 48+ random bytes, e.g. `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `COOKIE_SECURE` | ✔ | `true` |
| `CRON_SECRET` | ✔ | random string (Vercel sends it automatically to cron routes) |
| `PAYMENT_GATEWAY` | ✔ | `moyasar` (production refuses `sandbox` unless `ALLOW_SANDBOX_PAYMENTS=true` for a private staging site) |
| `MOYASAR_SECRET_KEY`, `MOYASAR_PUBLISHABLE_KEY`, `MOYASAR_WEBHOOK_SECRET` | for cards/Apple Pay/mada/STC Pay | from Moyasar dashboard |
| `TABBY_SECRET_KEY`, `TABBY_PUBLIC_KEY`, `TABBY_MERCHANT_CODE`, `TABBY_WEBHOOK_SECRET` | for Tabby | from Tabby |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | optional (legacy) | Prefer **Admin → Settings → Notifications & reviews → Email (SMTP)**: encrypted, testable, can be enabled/disabled. These variables are used only while nothing is saved there. |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ORDER_TEMPLATE` | optional (legacy) | Prefer **Admin → Settings → Notifications & reviews → WhatsApp Business**. Same fallback rule as SMTP. |
| `EXCHANGE_RATE_API_KEY` | optional | exchangerate-api.com key for display-currency rates. Without it, free no-key providers are used (see `.env.example`). |
| `EXCHANGE_RATE_API_URL`, `EXCHANGE_RATE_REFRESH_MINUTES`, `EXCHANGE_RATE_MAX_AGE_HOURS` | optional | Rate provider override, refresh interval (default 360 min), maximum age of cached rates during an outage (default 168 h). |
| `GEO_COUNTRY_HEADER`, `GEO_IP_LOOKUP_URL` | optional | Visitor-country detection for display currency. Not needed on Vercel (`x-vercel-ip-country` is used). Railway/VPS: set `GEO_COUNTRY_HEADER=cf-ipcountry` behind Cloudflare, otherwise the IP lookup (default api.country.is) is used. |

The server **refuses to start** in production if `MONGODB_URI` is missing, `JWT_SECRET` is shorter than 32 characters, or the sandbox gateway is selected.

4. Deploy. Then add the domain `celibery.international` in Vercel → Domains and update DNS at the registrar (Q35).

## 3. First-time data setup

Run once from your computer with production env vars loaded (e.g. `vercel env pull .env`):

```bash
npm install
npm run seed:base                       # categories, roles, collections, campaign templates, draft policies
npm run create-staff -- --name "Usama M. Usman" --email <work email> --role admin --title "BDM"
npm run create-staff -- --name "Shuja Mubeen" --email <work email> --role sales_executive --title "Online Sales Executive"
npm run import:products -- --file ./celibery-products.csv --dry-run   # validate
npm run import:products -- --file ./celibery-products.csv             # import
```

Each `create-staff` prints a single-use set-password link (72 h). No passwords are generated or stored by the scripts. **Never run `seed:demo` against production.**

## 4. Payment gateway configuration

Since the 3 Nov 2026 upgrade, gateway keys are entered by a Super Administrator in **Admin → Settings → Payments** (encrypted with `CREDENTIALS_ENCRYPTION_KEY`, masked, test/live sets, connection test, typed LIVE confirmation). Full steps: `docs/PAYMENTS-GUIDE.md`. The environment variables below remain a working fallback until credentials are saved in the dashboard.

### Moyasar (cards, mada, Apple Pay, STC Pay)
1. In Moyasar, enable the methods on the account (Apple Pay requires domain verification; STC Pay requires activation).
2. Webhooks: URL `https://<domain>/api/webhooks/moyasar`, events *payment paid / failed*, shared secret → `MOYASAR_WEBHOOK_SECRET`.
3. Test in **test mode** with test keys on a Preview deployment before switching to live keys. The adapter is implemented from Moyasar's public API but has **not** been verified against a real account yet.

### Tabby
1. Register the webhook `https://<domain>/api/webhooks/tabby` with header `X-Celibery-Webhook-Secret: <TABBY_WEBHOOK_SECRET>`.
2. Test with Tabby's test credentials. Authorised payments are captured automatically when verified.

### Other gateways (Tap, HyperPay, PayTabs)
Implement `PaymentProvider` (`server/src/integrations/payments/types.ts`) and register it in `integrations/payments/index.ts`. Checkout, orders, refunds and webhooks do not need changes.

## 4b. Media storage (direct uploads)

Vercel's file system is not persistent, so uploads need an S3-compatible bucket (AWS S3, Cloudflare R2, Backblaze B2, DigitalOcean Spaces…). Image/video **URLs** work without it.

1. Create a bucket; allow public read of objects (or put a CDN in front) → `MEDIA_PUBLIC_BASE_URL`.
2. Bucket CORS: allow `PUT` with header `Content-Type` from your store origin(s).
3. Set `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `MEDIA_PUBLIC_BASE_URL` (`S3_FORCE_PATH_STYLE=true` for providers that need it) and `MEDIA_STORAGE=s3`. These stay server settings: saved image/video URLs, deletions and the upload Content-Security-Policy depend on them, so they are not editable in the dashboard.
   Create an access key limited to that bucket (write + delete). Either set it as `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`, **or** leave both empty and let a Super Administrator add it in **Admin → Settings → Hosting & data → Media storage (S3) access key** (encrypted, masked, tested with a real write + delete before it can be enabled; rotate it there without a redeploy). Without a key the site runs normally and only direct uploads are disabled.
4. Redeploy: the build adds the bucket origin to the Content-Security-Policy `connect-src`.
Browsers upload straight to the bucket with 15-minute pre-signed URLs; the server then checks each file's real content before it can be used. On a single server with a persistent disk you may instead use `MEDIA_STORAGE=local` with `ALLOW_LOCAL_MEDIA_STORAGE=true` (files under `./uploads`, served at `/media`).

## 4c. Security headers, scheduled jobs, migration

- CSP comes from `server/src/lib/csp.ts`: the API sends it as a header, the Vite build writes it into `index.html`, and `vercel.json` adds `frame-ancestors`, HSTS, nosniff, Referrer-Policy and Permissions-Policy. After deploying, open every page with the browser console open and look for CSP violations; `CSP_CONNECT_SRC` / `CSP_REPORT_URI` extend it.
- Vercel Cron (needs `CRON_SECRET`): `/api/cron/release-reservations` (15 min) and `/api/cron/maintenance` (30 min: reconciles refunds whose gateway outcome was uncertain, removes abandoned uploads).
- After each deploy of this upgrade: `npm run migrate` (safe, idempotent — see `docs/UPGRADE-REPORT-2026-11-03.md` §5).

## 4d. Data residency (Q33)

Record the real regions in `APP_REGION`, `DATABASE_REGION` and `MEDIA_REGION`; they are shown read-only to staff in Admin → Settings → Hosting & data. Changing a region is a planned migration (new Atlas cluster / bucket in the approved region, data copy, cut-over, legal sign-off), never a dashboard switch.

## 5. After deploying — checklist

- `GET https://<domain>/api/health` returns `ok`.
- Admin → Settings → Payments shows each gateway enabled in the intended mode with "connection verified".
- Place a test order in gateway test mode → it reaches *Confirmed* only after the gateway confirms.
- Check emails/WhatsApp in Admin → Order → Customer notifications (`sent`, not `skipped`).
- Fill Settings → Store & contact and Legal & business (CR, VAT, address, WhatsApp) and approve the six policy pages.
- Upload logo, accent colour, hero video/banners, product photos.
- Remove demo data if a staging database was copied: `npm run seed:demo -- --remove`.

## Alternative: Railway / single Node server

The repository also runs as a long-running Node server (Railway, a VPS, a container).

**Recommended — one service, one origin:**

| Setting | Value |
|---|---|
| Build command | `npm ci && npm run build` |
| Start command | `npm start` |
| Environment | everything from `.env.example` for production, plus `SERVE_CLIENT=1`, `COOKIE_SAMESITE=lax` |
| Health check path | `/api/health` (returns 503 while the database is unreachable) |
| `PUBLIC_SITE_URL` / `CORS_ORIGINS` | the service's HTTPS domain (custom domain once DNS is ready) |
| `VITE_API_BASE_URL` | empty (the API is on the same origin) |

`SERVE_CLIENT=1` serves the built storefront and admin from the API process: same-origin cookies
(`SameSite=Lax`), one CSP, `sitemap.xml` / `robots.txt` / `llms.txt` from live data.

**Scheduled jobs:** there is no Vercel Cron outside Vercel. `npm start` runs the jobs in-process
(`server/src/jobs.ts`: expired stock reservations every 5 minutes; refund reconciliation and abandoned
uploads every 30 minutes). Every job is safe to run concurrently, so several instances are fine. Set
`DISABLE_INTERNAL_SCHEDULER=true` only if an external cron calls `/api/cron/*` with `Authorization: Bearer $CRON_SECRET`.

**Graceful shutdown:** on SIGTERM (sent before every redeploy) the server stops accepting connections,
finishes in-flight requests (up to 10 s) and closes the database connection.

### Hostinger (Business / Cloud web hosting → Websites → Add website → Node.js app)

Deploy as **one Express app**. The framework preset "Other" with no entry file leaves
`public_html/.htaccess` routing to nothing, and the site answers **403 Forbidden**.

| hPanel field | Value |
|---|---|
| Framework preset | **Express** (or "Other" if Express is not offered) |
| Node version | **22.x** (`engines: >=22.12`) |
| Root directory | `./` (repository root; npm workspaces build `server` and `client` from there) |
| Build command | `npm run build` |
| Output directory | leave **empty** (the build output `client/dist/index.html` is served by Express, not by the web server) |
| Entry file | `server.js` (repository root; starts `server/dist/server.js` with `SERVE_CLIENT=1`) |

`.npmrc` sets `include=dev`, so TypeScript and Vite are installed even when `NODE_ENV=production`.
Leave `VITE_API_BASE_URL` **unset**. If it is set, the storefront calls a different API origin.
Hostinger stops requests after 120 s. Keep `SUPPORT_AI_REPLY_BUDGET_SECONDS` below that.
Media must be S3-compatible. In MongoDB Atlas → Network Access, allow Hostinger's outbound IP.

**Two separate services (current Railway setup: storefront + API on different `*.up.railway.app` hosts)** still works:
the API needs `CORS_ORIGINS=<storefront origin>`, `PUBLIC_API_URL=<API origin>` (payment gateways send webhooks
there; the storefront host cannot receive them) and leaves `COOKIE_SAMESITE` empty (`none`), and the
storefront is built with `VITE_API_BASE_URL=<API origin>`. Register the Tabby webhook as
`<API origin>/api/webhooks/tabby`. Two cautions:

- `vite preview` (what `client`'s `allowedHosts` entry was added for) is a local preview tool, not a production
  web server — serve `client/dist` from a static host, or use the single-service setup above.
- `up.railway.app` is a public suffix, so the two services are *different sites*; the session cookie must be
  `SameSite=None`, which browsers that block third-party cookies (Safari, and Chrome with tracking protection)
  can refuse — customer and admin sign-in then fails. Use one service or a custom domain with
  `shop.` and `api.` subdomains of the same registrable domain.

**Media:** a Railway service disk is not persistent unless a volume is attached. Use `MEDIA_STORAGE=s3`, or attach a
volume, set `MEDIA_LOCAL_DIR` to its mount path and `ALLOW_LOCAL_MEDIA_STORAGE=true`.

**Backups:** enable MongoDB Atlas continuous backup (or scheduled snapshots) on the production cluster and test a
restore into a separate cluster before launch; media in S3 should use bucket versioning or a replication rule.

## AI providers (both assistants)

- Supported: Google Gemini, OpenAI, Anthropic Claude, OpenRouter, Groq and any OpenAI-compatible API
  (custom HTTPS base URL).
- **No AI key environment variables** — none are read. Keys are entered by the Super Administrator in
  **Admin → Settings → AI → AI providers**, stored encrypted with `CREDENTIALS_ENCRYPTION_KEY` (must be set;
  rotate with `CREDENTIALS_ENCRYPTION_KEY_PREVIOUS`), shown only masked, tested with "Test connection"
  (key → model → live test request) and then enabled. Replacing an expired key happens in the same place — no redeploy.
- Keys are accepted in whatever format the provider issues (no prefix rules).
- Choose the active and fallback provider per assistant, the fallback policy (default: only during
  temporary outages), temperature, max tokens and timeout in Settings → AI.
- `LLM_ALLOW_LOCAL_ENDPOINTS=1` (development only, ignored in production) allows `http://localhost`
  for a local OpenAI-compatible model server.
- Details: `production-audit/21_MULTI_LLM_PROVIDERS.md`.

## AI Store Manager

- Uses the providers above; it is switched on in Settings → AI.
- The assistant is **off** after deployment until a Super Administrator enables it.
- Details, security model and tests: `production-audit/19_AI_STORE_MANAGER.md`.

## Customer Support AI (storefront chat)

- No environment variables of its own; it uses the same encrypted Gemini / OpenAI keys with its own
  provider/model choice (Settings → AI → Customer Support assistant).
- **Off** after deployment. Switch it on in **Admin → Customer Support → Chatbot settings**.
- Details, security model and tests: `production-audit/20_CUSTOMER_SUPPORT_AI.md`.
