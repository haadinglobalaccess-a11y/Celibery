# Hosting Suspension Risk Register

**Date:** 30 November 2026 · **Deliverable 2**

Background: a *different* client's site was once suspended on Hostinger. This store has had **no** suspension or incident. This register covers suspension risks that can be prevented, and how a suspension would be survived if one happened anyway.

> No provider guarantees that an account will never be suspended. Railway's trust and safety page says that a full block takes **every service in the workspace offline**. Railway may also act on automated detection or third-party abuse reports. The defences are: (1) give a provider no legitimate reason to act, (2) keep the domain, DNS and backups **outside** the hosting account, so a suspension is an outage you can recover from and not a total loss.

## 1. Provider policies reviewed (official sources, 30 Nov 2026)

| Provider | Relevant terms | Implication for CELIBERY |
|---|---|---|
| **Railway** (live today) | [Acceptable Use](https://railway.com/legal/acceptable-use), [Fair Use](https://railway.com/legal/fair-use), [Terms](https://railway.com/legal/terms), [Trust & Safety](https://docs.railway.com/platform/trust-and-safety) | Prohibits reselling compute, evading usage or billing limits, and abusive bots or scrapers. Railway may restrict a service, a domain or the whole workspace. A paid plan does not exempt an account. A normal e-commerce store is a legitimate use |
| **Vercel** (`vercel.json` present, not live) | [Fair Use Guidelines](https://vercel.com/docs/limits/fair-use-guidelines), [Hobby plan](https://vercel.com/docs/plans/hobby) | **The Hobby plan is for non-commercial personal use only. All commercial use needs Pro or Enterprise.** A store taking payments on Hobby is in breach. If Vercel is ever used, it must be on **Pro** |
| **MongoDB Atlas** | Atlas terms; backup docs | Flex/shared tiers have limited backups (see the backup architecture doc) |
| **Cloudflare** (recommended) | Self-serve subscription terms | A normal storefront behind the proxy is standard use. Keep large video files on the media storage, not served through the cache |

The owner must read the current ToS and AUP of every provider before signing up. Terms change, and the summaries above come from the official pages linked.

## 2. Application-level checks (done on this codebase)

| Risk | Finding | Status |
|---|---|---|
| Malicious scripts / hidden redirects | None. CSP allows only own scripts. No third-party analytics or ad scripts | OK |
| Unnecessary outbound connections | Gateways, email, WhatsApp, LLM providers, currency rates and `api.country.is` (IP to country). All are business features. `country.is` can be removed by using Cloudflare's `CF-IPCountry` header | OK / improve |
| Open proxy / SSRF | The custom LLM endpoint is SSRF-guarded (HTTPS, public IPs only, re-checked before every call, no redirects). No other user-controlled fetch | OK |
| Upload execution | Magic-byte allow-list. No SVG, HTML or executables. Media served with `nosniff` and a sandbox CSP | OK |
| Exposed dev endpoints | The sandbox payment page is reachable in production because `ALLOW_SANDBOX_PAYMENTS=true` (C-01). Metrics are off unless `METRICS_TOKEN` is set. Cron endpoints need `CRON_SECRET` | **Fix C-01** |
| Public config files | `.env*` are git-ignored and never committed. `vite preview` serves only `client/dist` | OK |
| Spam vectors (email abuse is a top suspension cause) | Password reset: 5 per address per hour. Newsletter: 10 per IP per hour. Back-in-stock and tickets are rate limited. Email goes through SMTP/Resend, **not** the hosting provider's mail | OK |
| Excessive resources | In-process scheduler jobs are bounded. Global API limit 300/min/IP. AI chat now has daily caps (N-02). Videos belong on media storage | OK |
| Abusive bots | The crawler allow-list is only for SEO prerender. No scraping of third parties | OK |
| Phishing-like content | No login forms for third parties. The sandbox "payment" page **looks like a payment page on a live domain**. Removing it (C-01) also removes a possible false-positive phishing flag | **Fix C-01** |
| Copyright / IP | Product photos and video must be owned or licensed by the client. Brand assets are the client's. Payment logos are the providers' marks, used to show accepted methods | **Client confirms** |
| Legal identity | CR, VAT and address are blank on a transacting site (H-05). This is a regulatory risk (Ministry of Commerce) more than a hosting risk | **Client** |

## 3. Account-level risks (outside the code)

| # | Risk | Likelihood | Impact | Prevention | Owner |
|---|---|---|---|---|---|
| S-1 | Failed payment or expired card leads to services paused | Medium | Site offline | Business card on file, a backup card, billing alerts, billing email to a monitored inbox | Owner |
| S-2 | Usage spike above plan limits (Railway usage, Atlas, AI provider quota) | Medium | Throttling, a large bill, or a pause | Railway usage alerts and hard limit; Atlas billing alerts; AI provider monthly budget; chat daily caps (done) | Owner |
| S-3 | Abuse report (false positive, a competitor, a phishing scanner flag) | Low | Workspace restriction | Remove the sandbox payment page; legal pages; real contact details; an abuse contact email that is answered quickly | Owner |
| S-4 | Compromised developer account used for crypto-mining or spam on the workspace | Low | Suspension and data breach | MFA on GitHub, Railway, Atlas, registrar and Cloudflare; least-privilege team roles; no shared logins | Owner + developer |
| S-5 | Hosting account owned by the developer, not the client | **High (today)** | Client loses control | Move the projects to a **client-owned** Railway workspace, Atlas organisation and Cloudflare account. The developer is a member, not the owner | Owner |
| S-6 | Plan misuse (Vercel Hobby for commercial use) | Medium, if Vercel is used | Removal | Pro plan only | Owner |
| S-7 | Trial or abuse heuristics on new accounts | Low | Restriction | Verified business identity, a real payment method, no burst of new projects | Owner |

## 4. If a suspension happens anyway

See the [Disaster Recovery Plan](../disaster-recovery/DISASTER_RECOVERY_PLAN.md), scenario 2. The domain (registrar) and DNS (Cloudflare) sit outside the host, and the off-provider backups and repository sit elsewhere too. The store can be redeployed on the secondary provider and DNS switched over. Target recovery time: **4–8 hours**.
