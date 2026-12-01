# CELIBERY: Zero-Trust Pre-Launch Security Audit

**Date:** 30 November 2026
**Branch:** `feature/premium-polish` (last commit before this audit: `09ad70e`)
**Scope:** the whole repository. This audit adds to the 27 November production audit (`production-audit/`). It re-checks that audit's fixes and covers the code added since: the AI Store Manager, the public Customer Support AI, multi-LLM providers and the performance work, about 9,700 changed lines.
**Method:** source review, `npm audit`, a secret scan of tracked files, typecheck, lint, and the automated server test suite. No production system, DNS record, registrar setting or hosting account was accessed or changed.

> Deliverables 1 and 5 in one file: the complete security audit report and the security remediation report.
> Related: [suspension risk register](SUSPENSION_RISK_REGISTER.md) · [production readiness](../production-readiness/PRODUCTION_READINESS_REPORT.md)

---

## 1. Verdict

**At code level the application is in good shape. The live deployment is not ready for real customers.** The blocking items are configuration and operations, not code:

| # | Blocker | Owner | Status |
|---|---|---|---|
| 1 | The sandbox payment simulator runs in production (C-01): online orders can be "paid" without money | Owner + developer | **OPEN.** Kept on by the owner for testing; it must be off before launch |
| 2 | Staff 2FA is not enforced (`STAFF_MFA_REQUIRED`) | Owner | OPEN |
| 3 | No verified database backup or restore | Owner (Atlas access) | OPEN |
| 4 | Two-host Railway topology, and the storefront is served by `vite preview` (H-03) | Developer, with authorization | OPEN |
| 5 | CR and VAT numbers, address and contact details are blank, and the policies are drafts | Client + counsel | OPEN |
| 6 | No monitoring or alerting is active | Owner | OPEN |
| 7 | Moyasar and Tabby have never been tested with real test-mode keys | Developer, once keys exist | OPEN |

No **critical code vulnerability** is open. Four new code-level findings were made in this audit: two Medium, one Low and one Informational. Three of them are fixed (section 4); the AI-provider data transfer (N-04) needs the owner and counsel.

---

## 2. Architecture (as found)

| Layer | Implementation |
|---|---|
| Frontend | React + Vite SPA, bilingual (ar/en, RTL). `client/` |
| Backend | Node 22, Express 4, TypeScript. `server/`. The Vercel serverless entry is in `api/index.ts` |
| Database | MongoDB (Mongoose 8). Production requires a replica set (transactions). Atlas |
| Auth | JWT in an HttpOnly cookie that refers to a server-side `Session` (revocable). bcrypt in worker threads. TOTP 2FA with replay protection. Step-up re-authentication |
| Authorization | Role-based permissions (`lib/permissions.ts`), checked on the server for each route (`requirePermission`) |
| Payments | Moyasar (card, mada, Apple Pay, STC Pay) and Tabby adapters, plus a sandbox simulator. Webhooks are HMAC-verified and amounts are reconciled with the gateway |
| Media | Magic-byte sniffing (no SVG/HTML). Local disk, or S3-compatible storage / Cloudinary |
| Email/WhatsApp | SMTP or Resend; WhatsApp Cloud API. Credentials are encrypted with AES-256-GCM in the DB |
| AI | Admin Store Manager (staff, permissioned, propose → confirm). Public Customer Support chat (read-only tools). Providers: Gemini, OpenAI, Anthropic, OpenRouter, Groq, or a custom endpoint |
| Hosting (live) | Railway, two services: `celiberyclient-production.up.railway.app` (`vite preview`) and `celiberyserver-production.up.railway.app` (API). `vercel.json` exists but is **not** live |
| CI | GitHub Actions: secret scan, `npm audit --audit-level=high`, typecheck, lint, server tests, build, Playwright E2E |

---

## 3. OWASP review: what was verified

| Area | Result | Evidence |
|---|---|---|
| Password hashing | PASS | bcrypt, in worker threads (`lib/password-hash.ts`) |
| Login rate limiting / brute force | PASS | Per IP: 20 per 15 min. Per account: 10 failed per 15 min. Atomic lockout counter (`auth.service.ts`) |
| Admin MFA | **PARTIAL** | TOTP, recovery codes and replay protection exist. Enforcement depends on `STAFF_MFA_REQUIRED=true` (not set) |
| Sessions | PASS | Server-side, revocable. Staff sessions last at most 12 h. Fresh session id on every sign-in. A password change revokes all sessions |
| Password reset | PASS | Hashed single-use token. 5 emails per address per hour |
| Account enumeration | ACCEPTED | Registration returns 409 for an existing email (documented UX trade-off, rate limited) |
| RBAC / IDOR | PASS | Order access needs ownership or a hashed random access token. Admin routes are permission-gated. Support tickets and conversations are scoped to their owner or token |
| NoSQL injection | PASS | Strict Zod schemas on every route, plus global rejection of `$`-prefixed and prototype keys |
| XSS | PASS | No `dangerouslySetInnerHTML` or `innerHTML` in `client/src`. Strict CSP (`lib/csp.ts`). Markdown is rendered by a whitelist renderer |
| CSRF | PASS | A custom `X-Requested-With` header is required on writes. The webhook/cron exemption matches the full path (H-01 fix verified at `middleware/security.ts:17`) |
| CORS | PASS | Explicit origins only. HTTPS is enforced in production |
| Request limits | PASS | JSON 1 MB. Media limits are configurable |
| Error handling | PASS | Uniform error envelope, no stack traces to clients, a request id on every response |
| File uploads | PASS | Magic-byte allow-list (JPEG/PNG/WebP/AVIF/GIF/MP4/WebM). SVG, HTML and executables are refused. Media is served with `nosniff` and a sandbox CSP |
| Security headers | PASS (API/Express) / **PARTIAL (live storefront)** | Helmet, HSTS (1 y, includeSubDomains), CSP, Referrer-Policy, frame protection. The live storefront gets them from `vite preview` config; that server is the H-03 problem |
| Cookies | PASS / topology issue | HttpOnly, Secure in production. `SameSite=None` is forced by the two-site topology (H-03) |
| Secrets | PASS | `.env` and `.env.cloudinary` are git-ignored and were never committed. The tracked-file secret scan found nothing. Gateway, SMTP, AI and 2FA secrets are encrypted at rest with key rotation |
| Dependencies | PASS | `npm audit`: **0 vulnerabilities** (production and dev), 30 Nov 2026 |
| SSRF (custom LLM endpoint) | PASS | HTTPS only, no credentials in the URL, DNS resolution checked against private, loopback, link-local, CGNAT and metadata ranges before **every** call. Redirects are refused (`ai/llm/safe-url.ts`, `http.ts`) |
| Admin AI writes | PASS | Read tools are permission-filtered. Write tools only *propose*; the staff member confirms, permissions are re-checked at execution, high-risk actions need step-up re-authentication, and every action is audit-logged |
| Public AI prompt injection | PASS (by design) | Tools are read-only and limited to the public catalogue, the customer's own orders and verified guest lookups. Tool output is marked as data. Even a fully "jailbroken" model cannot change orders, prices or other customers' data |

### Payment lifecycle (Phase 4)

| Requirement | Result |
|---|---|
| Server-side payment verification | PASS. The order is marked paid only after the gateway's own record is fetched and amount and currency match |
| Never trust the browser | PASS. The return page triggers a server re-verification and does not accept a status from the client |
| Webhook signature verification | PASS. Constant-time HMAC comparison. Bad signatures are logged as `webhook.bad_signature` |
| Idempotency | PASS. Checkout idempotency key, webhook de-duplication, refund ledger |
| Server-side prices | PASS. Prices, discounts and VAT are recomputed on the server. The quote is informational |
| Order modification / IDOR | PASS |
| Refund security | PASS. `orders:refund` permission **plus** step-up re-authentication (M-01 fix verified) |
| Raw card data | PASS. Never touches the server; the gateway's hosted page or tokenization is used. Card-like numbers are stripped from checkout drafts |
| Audit logs | PASS. Admin actions, order history and refund ledger |
| **Sandbox simulator in production** | **FAIL (C-01, open by owner decision)** |
| **Real gateway tested** | **NOT VERIFIED (H-08)** |

---

## 4. New findings in this audit

### N-01 (Medium): the support chat let a visitor bypass the guest order-lookup limit. **FIXED**

- **Where:** `server/src/modules/support-ai/support.tools.ts` (`track_order`) and `support.service.ts`.
- **Problem:** failed guest order checks (order number plus email or phone) were capped at 5 **per conversation**. A conversation is identified only by a token the client sends. Leaving it out starts a new conversation with a fresh counter. With up to 4 tool calls per message and 8 messages per minute, one IP could make about 30 contact guesses per minute against a sequential order number. `GET /api/orders/track` allows 2 per minute.
- **Impact:** someone who knows a target's email or phone could find that person's order numbers, then read the items, status and courier tracking number. The address and contact details are never exposed.
- **Fix:** failed checks are now also counted **per visitor IP across all conversations**: 10 per hour, in the shared MongoDB rate-limit store, so the count holds across Railway replicas. When the limit is reached, the tool refuses and logs the security event `support.verify_limited`.
- **Test:** `server/tests/support-ai.test.ts` makes 10 failures in 10 *new* conversations, then checks that an 11th attempt is refused even with the correct email.

### N-02 (Medium): no daily spending cap on the public AI chat. **FIXED**

- **Where:** `server/src/modules/support-ai/support.routes.ts`.
- **Problem:** every chat message is a paid LLM call (up to 4 calls per message). The only daily cap was per conversation, and that can be bypassed the same way as N-01. An anonymous script, or a botnet, could run up the AI bill or use up the provider quota. The second outcome also disables the admin assistant.
- **Fix:** two shared limits run before the LLM is called:
  - `SUPPORT_AI_DAILY_PER_IP` (default **150** messages per IP per 24 h);
  - `SUPPORT_AI_DAILY_GLOBAL` (default **3000** messages per store per 24 h).

  The storefront already shows its "limit reached, contact us by WhatsApp or form" message on a 429 response.
- **Owner action:** also set a monthly **budget or hard limit in the AI provider's console**. That is the only cap that cannot be bypassed.

### N-03 (Low): the support assistant gave customers the wrong domain. **FIXED**

- The system prompt hard-coded "celibery.com". The project's domain is `celibery.international`. The prompt now uses the host of `PUBLIC_SITE_URL`.

### N-04 (Informational, compliance): chat messages go to a foreign AI provider

- Customer chat text, and order facts after verification, are sent to the configured LLM provider (Google, OpenAI, Anthropic and others, all outside KSA). This is a cross-border transfer under the PDPL. See [compliance checklist](../compliance/LEGAL_PAGES_AND_PDPL_CHECKLIST.md), item P-4. The privacy-policy draft now discloses it.

### Hardening: origin protection behind a WAF (new, off by default)

- Railway's own hostname stays publicly reachable, and Railway has no origin IP allow-list. With Cloudflare in front, attackers could still bypass the WAF by calling `*.up.railway.app` directly.
- New `ORIGIN_SHARED_SECRET`: when set, every request except `/api/health` and `/api/health/live` must carry the `X-Origin-Auth` header that a Cloudflare Transform Rule adds. Other requests get 403 and the event `origin.direct_access` is logged. It is off until configured, so current behaviour is unchanged. Test: `server/tests/origin-protection.test.ts`. Set-up: [Cloudflare configuration §6](../infrastructure/CLOUDFLARE_CONFIGURATION.md).

### Additional fix: policy links at checkout

- Checkout used to say "you agree to the Terms & Conditions and Privacy Policy" without links. It now links Terms, Privacy and Returns, each opening in a new tab (`client/src/pages/Checkout.tsx`).

---

## 5. Prior findings: status on 30 Nov 2026

| ID | Finding | Status |
|---|---|---|
| C-01 | Sandbox gateway live | **OPEN (owner decision; must close before launch)** |
| H-01 | CSRF guard blocked webhooks | Fixed and verified in code (`req.baseUrl + req.path`). Regression test with no extra headers (`audit-remediation.test.ts`) |
| H-02 | Webhook callback pointed at the storefront host | Fixed in code (`PUBLIC_API_URL`). **Needs the env var on Railway or the single-origin move** |
| H-03 | Two-site topology / `vite preview` | OPEN (deployment change needs authorization) |
| H-04 | Staff 2FA not enforced | OPEN (owner) |
| H-05 | Legal identity blank, draft policies | OPEN (client and counsel). Privacy draft improved |
| H-06 | Backups not verified | OPEN (owner) |
| H-07 | Developer `.env` points at a remote Atlas cluster | **OPEN. Re-observed 30 Nov:** the root `.env` still holds a single `mongodb+srv://` URI with credentials. The value was not printed or used. Confirm it is not production, and rotate it if it is |
| H-08 | Gateways never exercised | OPEN (needs test keys) |
| M-01 | Refunds without step-up | Fixed, verified in code |
| M-02 | No monitoring | OPEN (owner) |
| M-06 | Account lockout can be triggered by anyone who knows the email | Accepted for now. Alert on `auth.account_locked` for staff |
| L-07 | Visitor IP sent to `api.country.is` | Disclosed in the new privacy draft. Better: use the Cloudflare `CF-IPCountry` header (`GEO_COUNTRY_HEADER`) once Cloudflare is in front, which removes this third-party call |

---

## 6. Files changed in this audit

| File | Change |
|---|---|
| `server/src/modules/support-ai/support.tools.ts` | Per-IP failed-verification budget (N-01) |
| `server/src/modules/support-ai/support.service.ts` | Passes the visitor IP to the tools. The domain comes from config (N-03) |
| `server/src/modules/support-ai/support.routes.ts` | Daily per-IP and store-wide chat caps (N-02) |
| `server/src/config/env.ts` | `SUPPORT_AI_DAILY_PER_IP`, `SUPPORT_AI_DAILY_GLOBAL` and `ORIGIN_SHARED_SECRET` (validated, with defaults) |
| `server/src/app.ts` | Optional origin-protection middleware |
| `server/src/lib/security-log.ts` | New events `support.verify_limited` and `origin.direct_access` |
| `.env.example` | Documents the three new variables |
| `server/tests/origin-protection.test.ts` | New test |
| `server/src/seed/base-data.ts` | Privacy-policy **draft** describes the real data flows. Insert-only: production pages are not overwritten |
| `client/src/pages/Checkout.tsx` | Policy links at checkout |
| `server/tests/support-ai.test.ts` | Regression test for N-01 |

Business functionality is unchanged. The new limits only affect abusive volumes. Defaults can be raised with environment variables, no code change needed.

---

## 7. Limits of this audit

- No production access: Railway, Atlas, registrar, DNS, the gateway dashboards and AI consoles were not seen. Any statement about live configuration comes from the 27 Nov non-destructive probes.
- No DAST or load test was run against a staging environment. None exists yet (M-05).
- The code review concentrated on security-relevant paths and on all code added since 27 Nov. It was not a line-by-line review of every file.
- New dependency advisories appear over time. CI runs `npm audit` on every push.
