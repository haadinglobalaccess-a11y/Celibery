# SEO state and continuation record

Read this before planning. Do not redo passed tasks without a new reason.

```
project_id: celibery-international
domain: celibery.international (still served by Shopify on 2026-12-03)
phase: 0 (intake) with first P1 fix prepared
last_completed_task: MIG-01 (server 301 map for old Shopify URLs), tests pass locally
last_change_reference: uncommitted working tree on branch feature/premium-polish
last_verified_at: 2026-12-03
available_authority: local code changes only; push/deploy only on the owner's command
current_blocker: production catalogue (MIG-02), GSC/GA4 access (MEAS-01), business facts (ENT-01)
next_task: MIG-02: compare the 40 Shopify handles in URL_INVENTORY.csv with production product slugs
pending_measurements: none yet (no baseline)
user_requests_waiting: see "Questions for the owner" below
runner_status: not configured (work continues only when a session is started)
```

## Access matrix (no secrets here)

| Service | Status | Notes |
|---|---|---|
| Repository | Read/write locally | Branch `feature/premium-polish` |
| Live site (public) | Read | Shopify storefront audited by HTTP only |
| New site deployment (Hostinger) | Unknown | Need the live URL of the new app to test before cutover |
| Google Search Console | Unknown | Verification meta tag exists; owner and property type unknown |
| GA4 / GTM | None | Not set up |
| Bing Webmaster Tools | None | Can import from GSC once that exists |
| Google Business Profile | Unknown | Depends on physical-location eligibility |
| Merchant Center | None | Optional after launch (free listings) |

## Questions for the owner

1. Is the new site deployed somewhere already (Hostinger URL), and when is the domain switch planned?
2. Who owns Google Search Console for celibery.international? Please add the team as a user (no passwords in chat).
3. Were the Shopify products imported with the same handles as slugs (for example `cel-10-22-5w-10000-mah-powerbank`)?
4. Does CELIBERY have a customer-facing shop or office in Saudi Arabia (for Google Business Profile)?
5. Business facts for the footer and structured data: CR, VAT number, address (or "online only"), phone, WhatsApp, hours, official social profile links.

## Log

- 2026-12-03: Phase 0 started. Public audit of the live Shopify site: 54 sitemap URLs (+4 policy pages). Found MIG-01; implemented `server/src/modules/seo/legacy-redirects.ts`, wired in `server/src/app.ts` and `vercel.json`, test `server/tests/legacy-redirects.test.ts` (5/5 pass), typecheck and lint clean. Not committed or deployed.
- 2026-12-03: On-page pass on the new storefront (owner: ignore Shopify/domain and GSC for now). ONP-01, SCH-01..03, ONP-02 done. 61 SEO-related server tests pass; client and server typecheck and lint clean. Not committed.
