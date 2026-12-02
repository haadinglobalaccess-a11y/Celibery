# Production Security Checklist

Tick each line, and write the date and initials. ✅ = verified in code on 2 Dec 2026. ☐ = owner or production action, or not verifiable from code.

## 1. Before taking real orders (blockers)
- ☐ Real payment gateway live. Sandbox off (`/api/settings/public` must **not** show `"sandbox":true`) (AB-01)
- ☐ `STAFF_MFA_REQUIRED=true`, and every staff member has enrolled 2FA (AB-04)
- ☐ Messaging caps deployed and configured (AB-02)
- ☐ Name and URL filtering deployed (AB-03)
- ☐ Atlas backups on, and one restore drill passed (AB-06)
- ☐ Legal identity filled; policies approved (AB-16)
- ☐ Resend domain verified (SPF, DKIM, DMARC). WhatsApp templates approved
- ☐ `CREDENTIALS_ENCRYPTION_KEY`, `JWT_SECRET` and `CRON_SECRET` are set, unique and at least 32 random characters, and are stored only in the host panel

## 2. Application controls (verified in code)
- ✅ Prices, discounts, delivery and COD fee are computed on the server
- ✅ Checkout idempotency key; duplicate submits return the same order
- ✅ Atomic stock decrement, with compensation
- ✅ At most 3 open COD orders per phone
- ✅ Webhook secret checked, then the status is fetched from the gateway. Replays are de-duplicated. Amount and currency are checked
- ✅ Refunds are staff-only, permission-checked and idempotent
- ✅ Login: no enumeration, lock-out, per-IP and per-account limits
- ✅ Password reset: generic response, 5 emails/hour per address, all sessions ended
- ✅ Cookies: httpOnly, Secure, SameSite. Staff sessions at most 12 h
- ✅ CSRF header plus Origin check on state-changing requests
- ✅ `requireStaff` plus per-route permissions on `/api/admin`
- ✅ Zod validation and a 1 MB JSON limit. No `$where`. Regexes escaped
- ✅ Uploads: magic-byte check, allow-list (no SVG or HTML), random keys, size limits, inert serving
- ✅ AI: separate tool sets, order lookup verification limit, daily caps
- ✅ Secrets encrypted at rest; logs redacted
- ✅ `trust proxy` = exact hops (spoofed X-Forwarded-For does not bypass limits; tested live)

## 3. After every deploy (safe checks)
- ☐ `GET /api/health` → `ok`
- ☐ `GET /api/settings/public` → the expected gateway, no sandbox
- ☐ Storefront `/en`, a product page and the cart load. A **test** COD order to a staff email and phone, then cancel it in Admin
- ☐ The admin signs in with 2FA
- ☐ `GET /.env` and `/.git/config` on both domains → 404 or the app shell, never file contents
- ☐ Support chat answers a policy question
- ☐ `npm audit --omit=dev` → 0

## 4. Monthly
- ☐ Restore drill (`BACKUP_RECOVERY_GUIDE.md` §4)
- ☐ Review staff accounts and permissions; remove leavers
- ☐ Review the security events: login failures, account locks, bad webhook signatures, rate-limit hits
- ☐ Review Resend bounce and complaint rates, and the Meta quality rating
- ☐ `npm audit`; update dependencies on a branch, with the full test suite
- ☐ Rotate any key that someone who has left could have seen
