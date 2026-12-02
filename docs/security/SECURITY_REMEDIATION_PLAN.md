# Security Remediation Plan

**Date:** 2 December 2026
**Source:** `ULTIMATE_ANTI_ABUSE_AUDIT.md`
**Status (2 Dec 2026):** the owner approved Step 1, and Step 1 is **done**: AB-02, 03, 05, 07, 08 (code part), 09, 10, 12 and 14. Details and tests are in `ULTIMATE_ANTI_ABUSE_AUDIT.md` §6. The caps are host variables (see `.env.example`), not an admin screen. Step 2 remains with the owner.

## Step 1: code changes (developer). Approval needed; no feature is removed.

| Order | ID | Change | Files (planned) | Risk to features | Tests |
|---|---|---|---|---|---|
| 1 | AB-02 | Store-wide hourly and daily caps for email and WhatsApp, a per-recipient 24 h cap, and a store-wide hourly COD-order cap. Configurable in Admin → Settings → Notifications. Over the cap: queue, record `messaging.cap_reached`, alert the owner | `integrations/notifications/index.ts`, `order-confirmation.ts`, `models` (Settings), `orders/order.service.ts`, admin settings UI | Low: defaults sit far above real volume | New unit and integration tests. Existing notification tests must stay green |
| 2 | AB-03 | Contact and recipient names: reject URLs, domains, `@` and long digit runs at checkout, registration and profile. Outgoing messages use the first 40 characters and defang domains | `orders/order.schemas.ts`, `auth.schemas.ts`, `account` schemas, `notifications/*` | Low: real names never contain URLs | Schema tests, message-rendering tests |
| 3 | AB-07 | 60 s total budget per support-chat reply | `support-ai/support.service.ts` | None | Timeout test with a slow mocked provider |
| 4 | AB-05 | New security events, plus an owner alert email (at most 1 per type per hour) for: staff lock-out, webhook bad signature burst, COD burst, messaging cap, payment-failure burst | `lib/security-log.ts`, new `lib/alerts.ts`, `jobs.ts` | None | Unit tests for thresholds and de-duplication |
| 5 | AB-09 | Staff lock-out keyed by account and IP (not a global hard lock). Owner alert on any staff lock | `auth/auth.service.ts` | Low | Existing lock-out tests updated, new IP-scoped test |
| 6 | AB-10 | Newsletter double opt-in, and unsubscribe links in non-transactional email | `catalog` newsletter, templates | Low | New tests |
| 7 | AB-08 (part) | Real 404 for probe paths (`/.env*`, `/.git`, `wp-*`, `*.php`) when serving the client; remove the dead `/api` preview proxy | `app.ts`, `client/vite.config.ts` | None | Supertest probes |
| 8 | AB-12 | `npm audit fix` (lockfile only) | `package-lock.json` | None | Full suite |
| 9 | AB-14 | Already implemented (generic chat error). Deploy with this batch | done | — | done |

Each step is followed by: lint, typecheck, the full test suite (`npm test`), and a client build. Then push to the feature branch, and merge to `main` only on the owner's command.

## Step 2: production settings (owner). The developer must not change these without explicit approval.

| ID | Action | Where |
|---|---|---|
| AB-01 | Live Moyasar/Tabby keys, `PAYMENT_GATEWAY=moyasar`, remove `ALLOW_SANDBOX_PAYMENTS`. Until then, COD only or a visible test-store notice | Railway variables, Admin → Payments |
| AB-04 | `STAFF_MFA_REQUIRED=true`. Every staff member enrols 2FA | Railway variables |
| AB-06 | Atlas continuous backup, weekly off-site dump, first restore drill | Atlas, R2/B2 (`BACKUP_RECOVERY_GUIDE.md`) |
| AB-08 | Single-service deploy (API serves the storefront) on the chosen host | Railway or Hostinger |
| AB-13 | `MONGOMS_DISABLE_POSTINSTALL=1` in the build environment | Host build variables |
| AB-16 | Fill legal identity in Settings, approve the policy pages | Admin |
| — | Resend: verify the domain (SPF, DKIM, DMARC). Meta: approved templates only, transactional use | Resend, Meta Business |
| — | AI: enable billing on the Gemini key, or add Groq as fallback | Google AI Studio, Admin → AI |

## Step 3: verification after deploy
Run `PRODUCTION_SECURITY_CHECKLIST.md` §3, using safe and non-destructive checks only.
