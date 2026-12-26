# Cloudflare and Network Protection

**Status:** proposed configuration. Nothing has been configured. Changing nameservers needs explicit authorization.

Rule of this document: **every rule is tested against checkout, admin, payment webhooks and the API before it is left on.** A rule that blocks a gateway webhook costs real orders.

## 1. DNS
- Cloudflare is the authoritative DNS. The **registrar stays separate** and client-owned ([domain checklist](DOMAIN_PROTECTION_CHECKLIST.md)).
- Apex and `www` are proxied (orange cloud) as a CNAME to the Railway custom-domain target (CNAME flattening at the apex).
- Email records (MX, SPF, DKIM, DMARC) are **DNS only** (grey cloud).
- Turn on **DNSSEC** in Cloudflare, then add the DS record at the registrar.
- Export the zone (DNS → Records → Export) after every change, and store it with the backups.

## 2. SSL/TLS
| Setting | Value |
|---|---|
| Encryption mode | **Full (strict)**. Railway serves a valid certificate for the custom domain |
| Always Use HTTPS | On |
| Minimum TLS version | 1.2 |
| HSTS | Leave off in Cloudflare. **The app already sends HSTS** (1 year, includeSubDomains). Do **not** add `preload` until every subdomain is HTTPS-only for good; it is hard to undo |
| Automatic HTTPS Rewrites | On |

## 3. WAF and security rules

| # | Rule | Expression (summary) | Action | Why |
|---|---|---|---|---|
| W1 | Managed rules | Cloudflare Managed Ruleset (Pro) / Free managed ruleset | Default | OWASP-class attacks |
| W2 | **Allow gateway webhooks** | `http.request.uri.path starts_with "/api/webhooks/"` | **Skip**: Super Bot Fight Mode, rate limiting, managed challenge | Gateways cannot solve challenges. The app checks the HMAC signature itself |
| W3 | Protect cron endpoints | `starts_with "/api/cron/"` and not from the hosting scheduler | Block (Railway uses the in-process scheduler; these are only for Vercel) | Defence in depth (the app already needs `CRON_SECRET`) |
| W4 | Block config probes | path contains `/.env`, `/.git`, `wp-admin`, `wp-login`, `phpmyadmin`, `xmlrpc.php` | Block | Noise reduction (nothing like this exists in the app) |
| W5 | Admin API | `starts_with "/api/admin/"` and threat score high / bot | Managed challenge | Staff are humans in a browser. Do **not** challenge `/api/admin/*` XHR for verified sessions; test with a real staff login |
| W6 | Country rules | — | **Not recommended** | The business sells in KSA but customers travel, and gateways call from abroad. Use rate limits instead |

**Bot protection:** on Free, **do not enable Bot Fight Mode**. It cannot be skipped per path and can block payment webhooks. On Pro, use **Super Bot Fight Mode** with W2 as the skip rule, and "Definitely automated → Managed Challenge" (not Block) for page paths only.

## 4. Rate limiting (on top of the app's own limits)

| Path | Threshold (per IP) | Action |
|---|---|---|
| `/api/auth/login`, `/api/auth/register`, `/api/auth/forgot-password` | 30 per 10 min | Managed challenge |
| `/api/checkout` | 30 per 1 min | Block for 1 min |
| `/api/support-ai/chat` | 20 per 1 min | Block for 1 min |

The app already enforces stricter limits per account and per IP. Cloudflare stops floods before they reach the origin. Set `TRUST_PROXY_HOPS=2` first (section 6), or every visitor appears to come from Cloudflare's IPs.

## 5. Caching
| Path | Rule |
|---|---|
| `/assets/*` | Cache everything, edge TTL 1 year (hashed file names; the app already sends `immutable`) |
| `/brand/*`, `/placeholders/*`, `/favicon.ico` | Cache, respect origin |
| `/api/*` | **Bypass cache** (the app sends `no-store`) |
| `/admin*`, `/{lang}/account*`, `/{lang}/checkout*` | Bypass cache |
| HTML pages | Respect origin (`no-cache`) so deploys take effect immediately |

Do not turn on "Cache Everything" site-wide. It would cache personalised pages.

## 6. Origin protection (new in code: `ORIGIN_SHARED_SECRET`)

Railway's own hostname `*.up.railway.app` stays reachable, and Railway has no IP allow-list. Without this step, attackers could bypass the WAF.

1. Generate a secret: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
2. Cloudflare → Rules → **Transform Rules → Modify Request Header** → *Set static* `X-Origin-Auth` = secret, for all incoming requests to the zone.
3. Railway → variables: `ORIGIN_SHARED_SECRET=<secret>` and `TRUST_PROXY_HOPS=2`. Redeploy.
4. **Verify:**
   - `curl -s -o /dev/null -w "%{http_code}" https://<railway-host>/api/categories` returns **403** (logged as `security:origin.direct_access`);
   - `curl https://<domain>/api/categories` returns 200;
   - `curl https://<railway-host>/api/health` returns 200 (Railway health checks still work);
   - sign in, add to cart, check out with COD, and confirm a gateway **test webhook** arrives (Moyasar dashboard → webhook logs show 2xx).
   - In the logs, a `rate_limit.exceeded` line shows the visitor's real IP, not a Cloudflare IP.
5. Rotate the secret: change the Transform Rule and the Railway variable together (seconds of 403 in between; do it at a quiet time).

## 7. Geo header (removes a third-party call)
Nothing to set for the visitor's country: prices are always SAR until the visitor picks another currency, and visitor IPs are never sent to a lookup service (L-07).

## 8. Test checklist (run after every rule change)
- [ ] Storefront home, product, search (ar and en) on desktop and mobile
- [ ] Customer register, sign in, sign out on Safari iOS and Chrome Android
- [ ] Guest checkout with COD; card checkout in gateway **test mode**
- [ ] Moyasar and Tabby webhook delivery shows 2xx in their dashboards
- [ ] Admin sign-in with 2FA; an admin product save; image upload
- [ ] Support chat sends a message
- [ ] Origin direct access returns 403; health returns 200
