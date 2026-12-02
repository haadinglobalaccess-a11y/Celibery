# CELIBERY International: Anti-Abuse, Anti-Fraud and Production Security Audit

**Date:** 2 December 2026
**Scope:** whole repository and working tree (commit `d1393e5` plus two uncommitted files), the dependency tree, and the live Railway deployment.
**Method:**
- Read-only. No code was changed, no script under investigation was executed, and no live data was written.
- Live checks were plain GET requests, plus one rate-limit header check.
- The previous report (`HOSTING_ANTI_SUSPENSION_AUDIT_2026-12-02.md`) was re-checked, not assumed.

**This audit does not guarantee that the site cannot be attacked or suspended.** "Not found" means the checks below found nothing.

## 1. Summary

| Severity | Count | IDs |
|---|---|---|
| CRITICAL | 1 | AB-01 |
| HIGH | 3 | AB-02, AB-03, AB-04 |
| MEDIUM | 5 | AB-05 … AB-09 |
| LOW | 6 | AB-10 … AB-15 |
| INFORMATIONAL | 4 | AB-16 … AB-19 |

**Re-scan results (Phase 1, all re-run today):**
- 644 tracked files.
- 466 packages; `npm audit --omit=dev` = 0.
- Dev-only: `cross-spawn` 7.0.6 (via eslint).
- No malware, web shells, miners, obfuscated payloads, unexpected executables, hidden redirects or unexpected outbound hosts.
- No hardcoded production secrets.
- Every package comes from `registry.npmjs.org`.
- Install scripts exist only in dev packages (`esbuild`, `fsevents`, `mongodb-memory-server`).

Details of the scan method are in `HOSTING_ANTI_SUSPENSION_AUDIT_2026-12-02.md` §2. All of it was re-run with the same results.

## 2. Verified protections (working as intended)

| Area | Verified in code | File |
|---|---|---|
| Server-side pricing | The cart sends only `productId` and `quantity`. Prices, discounts, delivery and COD fee are recomputed from the database at quote and at order creation | `server/src/modules/orders/order.schemas.ts`, `order.service.ts` |
| Duplicate orders | `idempotencyKey` is required. A unique index makes a replay return the same order | `order.service.ts` (11000 on `idempotencyKey`) |
| Stock races | Conditional atomic decrement `{ stock: { $gte: qty } }` with compensation on failure | `order.service.ts:411`, `:499` |
| Coupon abuse | Usage limit is reserved atomically. Per-customer limit is counted by phone and by email. First-order and signed-in rules apply. Promotions never stack | `order.service.ts:111-188, 425-433` |
| Fake COD | At most 3 open COD orders per phone (`MAX_OPEN_COD_ORDERS_PER_PHONE`) | `order.service.ts:126-395` |
| Payment truth | Webhooks must pass a shared secret (Moyasar `secret_token`, Tabby header). The outcome is then **fetched from the gateway**; the webhook body and the browser are never trusted | `server/src/modules/payments/payment.routes.ts` |
| Replayed callbacks | `ProcessedEvent` unique `(provider, eventId)` with lease and status lifecycle | `payment.routes.ts`, `webhook-lifecycle.ts` |
| Amount and currency | Authorisation amount and currency are compared before capture. A mismatch is never captured | `payment.service.ts:111-139` |
| Refunds | Staff only, with permission, idempotency key and refund state machine | `refund.service.ts`, `order.schemas.ts` |
| Login | Same message and timing for unknown accounts. 5 failures lock for 15 min. Per-IP (20/15 min) and per-account (10 failed/15 min) limits. A 503 never counts as a failure | `auth.service.ts:48-84`, `middleware/security.ts` |
| Password reset | Identical response whether or not the account exists. 5 emails/hour per address. Token hashed. Resetting ends all sessions (`tokenVersion`) | `auth.controller.ts:76`, `auth.service.ts:100-110` |
| Sessions | httpOnly, Secure, SameSite cookie. Staff sessions max 12 h, customers 7 days. Server-side session record | `middleware/auth.ts:39-75` |
| CSRF | State-changing requests require `X-Requested-With: celibery` and an allowed Origin | `middleware/security.ts:12-19` |
| Admin access | `requireStaff` on all of `/api/admin`, plus per-route `requirePermission`, re-auth for sensitive actions, and audit log | `modules/admin/index.ts:22` |
| Client IP | `trust proxy` = exact hop count. Live test: a spoofed `X-Forwarded-For` did **not** reset the limit | `app.ts:70` |
| NoSQL injection | Zod validation on bodies, params and queries. Raw query reads are coerced with `String()`/`typeof`. No `$where`. Search regexes are escaped. JSON body limit 1 MB | `middleware/validate.ts`, `app.ts:114` |
| Uploads | Content sniffed (magic bytes) against the declared type. Allow-list: JPEG, PNG, WebP, AVIF, GIF, MP4, WebM (no SVG or HTML). Random keys. Size limits (reviews 5 MB, 3 photos). Local media served inert (sandbox CSP, `nosniff`, no dotfiles) | `media.service.ts`, `review.service.ts`, `app.ts:120-135` |
| Email HTML | Template text and customer values are HTML-escaped. Control characters stripped. Subject cannot contain newlines | `notifications/templates.ts`, `order-confirmation.ts` |
| Retries | Order confirmation retries are bounded (back-off 1, 5, 15, 60, 180 min, `maxAttempts`) with an atomic claim. No infinite loops | `order-confirmation.ts` |
| AI | Separate admin and customer tool registries. Order lookup needs verification (10 failures per IP per hour). Daily per-IP and store-wide caps | `support-ai/*` |
| Secrets | Integration keys encrypted (AES-256-GCM). Logs redact secrets | `lib/secrets.ts`, `lib/logger.ts` |

## 3. Findings

### AB-01: CRITICAL: the live site takes "payments" through the sandbox simulator
- **Where:** live API `GET /api/settings/public` → `"gateway":"sandbox","sandbox":true`, with card, Apple Pay, STC Pay and Tabby all shown. Route: `server/src/modules/payments/payment.routes.ts` (`/payments/sandbox/:ref/complete`). Enabled by `PAYMENT_GATEWAY=sandbox` + `ALLOW_SANDBOX_PAYMENTS`.
- **What happens:** the sandbox "gateway" lets the buyer choose the outcome. Pressing "success" marks the order **paid**, and no money moves.
- **Exploitation:** anyone can place a card order, click success and receive a paid order. Staff who trust "Paid" would ship goods for free.
- **Business impact:** direct loss of goods. Fake revenue in reports.
- **Hosting impact:** none directly, but a payment provider or bank would view this as a fraud exposure.
- **Remediation (owner decision):**
  - before any real customer: switch to live Moyasar/Tabby keys (`PAYMENT_GATEWAY=moyasar`) and remove `ALLOW_SANDBOX_PAYMENTS`;
  - until then, either take **COD only** or show a clear "test store, no real orders" notice;
  - staff must not ship sandbox-paid orders.
  - Code is already correct; this is a production environment setting. Known since the 30 Nov audit (C-01), and still open.

### AB-02: HIGH: public checkout can send store email and WhatsApp to any address, with no overall cap
- **Where:** `order.service.ts:526` → `notifyOrder()` (`integrations/notifications/index.ts:96-129`) and `queueOrderConfirmation` (`order-confirmation.ts`).
  - A COD order is "confirmed" immediately, so the confirmation email and the WhatsApp template go out at once.
  - `sendEmail` and `sendWhatsAppTemplate` have no daily or hourly cap and no per-recipient cap.
- **Exploitation:**
  - a bot places COD orders with victims' emails and phone numbers. The limits are 20 checkouts per minute per IP and 3 open COD orders per phone, but phones rotate and many IPs are cheap;
  - each order makes CELIBERY's domain send an email and a WhatsApp message to someone who never ordered.
- **Business impact:** spam complaints, recipients blocking the number, Resend domain reputation damage or account suspension, Meta quality rating dropping (template sending is limited or the number banned), and stock tied up by fake orders.
- **Hosting impact:** an outbound message surge is a classic acceptable-use trigger for email providers and hosts.
- **Remediation (code, needs approval):**
  1. a configurable store-wide cap per hour and per day for transactional email and for WhatsApp, in Settings with safe defaults. Above the cap, messages queue and the admin is alerted;
  2. a per-recipient cap (e.g. 5 emails and 3 WhatsApp per address or number per 24 h);
  3. a store-wide cap on new COD orders per hour, with an alert;
  4. optional, progressive bot challenge (Cloudflare Turnstile) on checkout **only** when the hourly COD rate exceeds a threshold. No fingerprinting.

### AB-03: HIGH: customer-controlled text travels inside store messages (phishing vector)
- **Where:** `contact.name` (`order.schemas.ts:45`, 2–120 characters, any text) is placed in the order email (`customer_name`) and in the WhatsApp template parameters (`index.ts:119`). The same applies to the shipping address name and the customer note shown to staff.
- **Exploitation:** name = "Your account is suspended, verify at evil-site.com". The victim receives an **authentic CELIBERY email or WhatsApp** that contains the attacker's text and link. HTML is escaped, but mail and WhatsApp clients auto-link plain URLs.
- **Impact:** phishing sent through CELIBERY's own, trusted channels. Meta and email providers punish this hard.
- **Remediation (code, needs approval):**
  - reject names containing URLs, domains, `@`, or digit runs longer than 6;
  - in outgoing messages, use only the first 40 characters of the name and defang any `.`-domain pattern;
  - existing orders are unaffected.

### AB-04: HIGH: staff two-factor authentication is not enforced
- **Where:** `server/src/config/env.ts:181-254` → `STAFF_MFA_REQUIRED` is unset in production (startup prints a NOTICE).
- **Exploitation:** a phished or reused admin password gives full admin control: orders, refunds, customer data and integration keys.
- **Remediation (owner, environment variable):** set `STAFF_MFA_REQUIRED=true` (and confirm `CREDENTIALS_ENCRYPTION_KEY` is set) at handover. Every staff member enrols an authenticator app.

### AB-05: MEDIUM: monitoring writes events but nobody is alerted
- **Where:** `server/src/lib/security-log.ts`. It has 28 event types, sent to stdout only. There are no events for checkout volume, payment failures, email or WhatsApp volume, or upload anomalies. Sentry is optional (`lib/error-reporting.ts`).
- **Impact:** abuse (AB-02), credential stuffing or a webhook attack is discovered late, or by the provider first.
- **Remediation:**
  - add events: `checkout.cod_burst`, `messaging.cap_reached`, `payment.failure_burst`, `upload.rejected`;
  - add a small threshold-based admin alert (email to the owner, at most one per event type per hour);
  - set up log drains or Sentry on the host.

### AB-06: MEDIUM: no verified backups
- **Where:** `docs/disaster-recovery/BACKUP_ARCHITECTURE.md` describes the design, but there is no evidence that Atlas backups or snapshots are on, and no restore test has been done. The Atlas tier could not be verified from here.
- **Impact:** one bad deletion or a compromise means permanent data loss (orders, customers, invoices).
- **Remediation:** see `BACKUP_RECOVERY_GUIDE.md`. Atlas M10+ with continuous backup, a weekly `mongodump` to R2/B2, and a monthly restore drill with `scripts/verify-restore.mjs`.

### AB-07: MEDIUM: the AI support request can run past host time limits
- **Where:** `support-ai/support.service.ts` (`MAX_SUPPORT_STEPS = 4`) × 45 s provider timeout (`ai/llm/types.ts`), plus the fallback provider.
- **Impact:** requests of several minutes hold connections. On Hostinger (120 s limit) they become 5xx errors and resource warnings. The live test on 1 Dec saw 45 s timeouts and Gemini quota exhaustion.
- **Remediation:** a total budget of 60 s per chat reply, then the generic busy message.

### AB-08: MEDIUM: the storefront runs on `vite preview`, with a dead `/api` proxy
- **Where:** Railway storefront service; `client/vite.config.ts` (`preview.proxy['/api'] → localhost:4000`).
- **Impact:** not a production server. `/api/*` on the storefront domain returns 500. Every unknown path (`/.env`, `/wp-admin`) returns 200 (verified: the app shell, **no file contents**). Scanners and hosts read this as noise.
- **Remediation:** serve the storefront from the API process (`app.ts` `serveClient`, already implemented). That gives one process and real 404s for probe paths. This is a deployment change.

### AB-09: MEDIUM: targeted lock-out of staff accounts
- **Where:** `auth.service.ts:48-57`. 5 wrong passwords lock any account for 15 minutes, including the owner's.
- **Exploitation:** someone who knows the admin email keeps the admin locked out, from many IPs.
- **Remediation:** for staff, lock the **password step only for the offending IP or browser**, or require MFA instead of a hard lock. Alert the owner when a staff account locks (the `auth.account_locked` event exists).

### AB-10: LOW: back-in-stock and newsletter have no double opt-in
- **Where:** `restock.routes.ts` (20/hour/IP) and `catalog.routes.ts` newsletter (10/hour/IP).
- **Impact:** a third party can subscribe someone else's address. Restock sends one email later. Newsletter consent cannot be proven.
- **Remediation:** a confirmation email with a link before activation (newsletter at least), and an unsubscribe link in every non-transactional email.

### AB-11: LOW: registration reveals whether an email has an account
- **Where:** `auth.service.ts:22` `EMAIL_IN_USE`.
- **Impact:** email enumeration at 20/15 min/IP.
- **Remediation:** acceptable trade-off for UX. Optionally respond generically and email the owner of the address instead.

### AB-12: LOW: `cross-spawn` 7.0.6 (dev-only, rated critical)
- **Remediation:** `npm audit fix` (lockfile only).

### AB-13: LOW: dev install scripts on production builds
- **What:** `mongodb-memory-server` downloads about 100 MB on full installs.
- **Remediation:** `MONGOMS_DISABLE_POSTINSTALL=1` in build environments.

### AB-14: LOW: the public AI chat error revealed provider and quota details
- **Status:** **fixed locally, not deployed** (`support.service.ts`, test in `support-ai.test.ts`).

### AB-15: LOW: local `.env` files
- **What:** `.env` and `.env.cloudinary` exist in the working folder (git-ignored).
- **Rule:** never upload the folder by FTP or ZIP to a web root.

### INFORMATIONAL
- **AB-16:** The legal identity (CR, VAT, legal name, address, email) is blank in Settings, and policies v2 are still in **draft**. They must be approved before launch (E-Commerce Law disclosure).
- **AB-17:** Webhooks use shared secrets, the method each provider documents. They are not HMAC body signatures. The real protection is the server-side status fetch.
- **AB-18:** Inventory uses atomic per-item updates with compensation, not a multi-document transaction. This is correct for the current flow; re-check if bundles grow more complex.
- **AB-19:** Rate limits are IP-based plus account and phone keys. There is no CAPTCHA anywhere today. Add one only progressively (AB-02).

## 4. Hosting anti-suspension (Phase 8)

| Risk | Status |
|---|---|
| CPU or RAM loops | None found. Two in-process timers (`jobs.ts`). Two bcrypt worker threads (`PASSWORD_HASH_THREADS`, set 0 if threads count as processes) |
| Unauthorized cron | None. `/api/cron/*` needs `CRON_SECRET` |
| Outbound traffic | Expected hosts only. **Uncapped messaging is the main risk (AB-02)** |
| SMTP | Resend over HTTPS. SMTP only if configured. No open relay: recipients come only from orders, users, subscribers and staff |
| Disk | No log files. Uploads go to S3/R2 (local disk refused on non-persistent hosts). No temporary files |
| Binary downloads | Dev only (AB-13) |
| Long requests | AI chat (AB-07) |
| Probe-path noise | AB-08 |
| Plan fit | Hostinger Business, Cloud or VPS only. Not Single/Premium shared hosting |

## 5. Not verifiable from here (disclosed)
- Atlas backup settings, tier, network access list and database-user privileges.
- Railway and production environment variables (only their effects were observed).
- Resend domain authentication (SPF, DKIM, DMARC) and Meta WhatsApp quality rating.
- Real gateway behaviour with live keys (never tested: H-08).
- Whether staff have enrolled 2FA.

## 6. Fixes completed (2 December 2026, approved by the owner)

| ID | Fix | Where |
|---|---|---|
| AB-02 | Sending caps: store-wide per hour and per day per channel, plus per recipient per 24 h, counted from the delivery log (shared across instances). Over a cap: recorded as skipped, order confirmations held and retried after an hour, `messaging.cap_reached` event, owner alert. Password reset, staff and alert emails exempt. COD-volume alert (`checkout.cod_burst`); orders are never refused for volume | `integrations/notifications/limits.ts`, `notifications/index.ts`, `order-confirmation.ts`, `orders/order.service.ts`, `config/env.ts` |
| AB-03 | Names with links, domains, `@`, markup or digit runs of 6 or more are refused (checkout contact, delivery recipient, registration, profile, support ticket). Every name is defanged and cut to 40 characters before it goes into an email or WhatsApp message | `lib/person-name.ts`, schemas, notifications |
| AB-05 | Owner alert emails, at most one per type per hour: staff account locked, 2FA turned off or reset, webhook or cron secret bursts, `authz.denied` bursts, messaging caps, COD bursts | `lib/alerts.ts`, `lib/security-log.ts` |
| AB-07 | Total time budget per support reply (`SUPPORT_AI_REPLY_BUDGET_SECONDS`, default 60). Each provider gets only the remaining time | `ai/engine.ts`, `support-ai/support.service.ts` |
| AB-08 | Real 404 for scanner paths (`.env`, `.git`, `wp-*`, `*.php`, backups) from the API when it serves the storefront, and from `vite preview`. The dead `/api` preview proxy is removed when the API is a separate service | `lib/probe-paths.ts`, `app.ts`, `client/vite.config.ts` |
| AB-09 | Known-device sign-in: a browser that signed in before is judged on its own failures, so attempts from elsewhere cannot lock the owner out, and its own failures do not lock the account for others. Others still face the account lock and the per-account limit | `lib/known-device.ts`, `auth/*`, `middleware/security.ts` |
| AB-10 | Newsletter double opt-in with an emailed confirmation link (single step only while no email provider is configured) | `catalog.controller.ts`, `catalog.routes.ts`, `HomeSections.tsx` |
| AB-12 | `npm audit fix`: `npm audit` reports 0 vulnerabilities | `package-lock.json` |
| AB-14 | Generic public AI error | `support-ai/support.service.ts` |

**Verification:** `server/tests/anti-abuse.test.ts` and new cases in `support-ai.test.ts`. Full suite: **58 files, 552 tests passed**. Lint, typecheck and both production builds are clean.

**Still open (owner actions):**
- AB-01: real payment gateway; until then, sandbox card methods unticked, COD only.
- AB-04: `STAFF_MFA_REQUIRED=true`.
- AB-06: backups.
- AB-08: single-service deploy.
- AB-13: `MONGOMS_DISABLE_POSTINSTALL`.
- AB-16: legal identity and policy approval.
- Resend domain verification, and confirming the registrar's domain-ownership email.
