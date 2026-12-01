# Recommended Hosting Architecture and Monthly Cost

**Date:** 30 November 2026 · **Deliverables 3 and 12**
**Status:** recommendation only. No provider was changed, nothing was purchased and nothing was deployed. Every change below needs the owner's explicit authorization ([list](../production-readiness/EXTERNAL_ACTIONS_REQUIRING_AUTHORIZATION.md)).

## 1. What the application needs

| Need | Why |
|---|---|
| A long-running Node 22 process (or serverless with cron) | Express API. An in-process scheduler releases stock reservations, retries emails and reconciles refunds |
| MongoDB **replica set** | Checkout and refunds use multi-document transactions |
| S3-compatible object storage | Product images and videos (`MEDIA_STORAGE=s3`) |
| HTTPS on one registrable domain | Session cookie with `SameSite=Lax` (fixes H-03 Safari/iOS sign-in) |
| Low latency to Saudi Arabia | Customers are in KSA |

The project already supports two deployment modes, so no re-architecture is needed:
- **Single server:** `npm run build && npm start` with `SERVE_CLIENT=1`. Express serves the storefront and the API.
- **Vercel:** static client, serverless API and Vercel Cron, already configured in `vercel.json`.

## 2. Provider comparison (for this project)

| Provider | Fit | Strengths | Weaknesses / policy notes |
|---|---|---|---|
| **Railway** (current) | ★★★★ | Already deployed and working. Long-running Node fits the scheduler. Simple. Previous deployments can be redeployed (rollback) | No Middle East region. No IP allow-list for the origin (solved by `ORIGIN_SHARED_SECRET` + Cloudflare). A full block takes the whole workspace offline |
| **Vercel** | ★★★★ (as secondary) | `vercel.json` is complete and tested. Global edge for static files. Crons built in | **Hobby is non-commercial only: Pro is required.** Serverless cold starts. 30 s function limit |
| **Render** | ★★★ | Similar to Railway, Frankfurt region | Would need a new config. Free tier sleeps (not for production) |
| **AWS** (App Runner/ECS + Bahrain `me-south-1` or UAE `me-central-1`) | ★★★ (later) | Closest regions to KSA. Very mature security | Much higher operational complexity and cost for a small team. Over-engineering for launch |
| **Google Cloud** (Dammam `me-central2`) | ★★ | In-Kingdom region | Google states the Dammam region is sold to KSA customers **only through CNTXT**. More complex procurement |
| **Azure** | ★★ | Has a planned/available KSA presence | No project tooling for it. Highest switching cost |

## 3. Recommendation

| Role | Recommendation | Notes |
|---|---|---|
| **1. Primary hosting** | **Railway, Pro plan, one service** (`SERVE_CLIENT=1`, `COOKIE_SAMESITE=lax`), in a **client-owned workspace** | Keeps what works, fixes H-02, H-03 and L-01, and retires `vite preview`. Add a separate **staging** service with test-mode gateway keys |
| **2. Database** | **MongoDB Atlas dedicated M10 or larger**, Cloud Backup with **continuous backup / point-in-time restore** turned on, in a **client-owned Atlas organisation** | MongoDB documents that Flex clusters have no continuous backup or PITR and take one fixed daily snapshot. PITR needs a dedicated tier. Put it in the same region as the app (latency on every query). The data-residency decision (Q33) may require a Middle East region; see section 5 |
| **3. DNS and security** | **Cloudflare** (Pro plan recommended, Free is acceptable at launch) as authoritative DNS, proxy, WAF and CDN | [Cloudflare configuration](CLOUDFLARE_CONFIGURATION.md). Static assets are cached at Cloudflare's KSA locations, which cuts load time |
| **4. Independent backup storage** | **Backblaze B2 or Cloudflare R2 in a separate account** (not the hosting account), with Object Lock / versioning | Holds encrypted nightly `mongodump` archives and a media copy. [Backup architecture](../disaster-recovery/BACKUP_ARCHITECTURE.md) |
| **5. Secondary recovery environment** | **Vercel Pro** using the existing `vercel.json`, pointed at the same Atlas cluster (or a restored one) | The cold standby is already built and tested in this repo. Switching is a DNS change at Cloudflare. **Not automatic failover**: a documented manual switch, target time 1–2 h |

### Architecture diagram

```mermaid
flowchart LR
  C[Customers in KSA<br/>browser / mobile] -->|HTTPS| CF[Cloudflare<br/>DNS · WAF · DDoS · CDN · rate limits]
  CF -->|X-Origin-Auth secret| RW[Railway Pro<br/>CELIBERY app: Express + storefront<br/>SERVE_CLIENT=1]
  CF -. manual DNS switch in a disaster .-> VC[Vercel Pro<br/>standby, same repo]
  RW --> DB[(MongoDB Atlas M10+<br/>replica set · PITR)]
  VC -.-> DB
  RW --> S3[(Media storage<br/>S3 / R2 / Cloudinary)]
  RW --> GW[Moyasar · Tabby]
  GW -->|signed webhooks| CF
  RW --> MSG[Email · WhatsApp]
  RW --> AI[LLM provider<br/>budget-capped]
  DB -->|nightly encrypted mongodump| BK[(Off-provider backups<br/>B2 / R2 · Object Lock<br/>separate account)]
  S3 -->|replication / sync| BK
  REG[Domain registrar<br/>client-owned · locked · auto-renew] -->|nameservers| CF
  MON[Uptime + Sentry<br/>independent of the host] -.checks.-> CF
```

## 4. Monthly cost estimate (USD, indicative, **verify on each pricing page before purchase**)

| Item | Launch (lean) | Recommended |
|---|---|---|
| Railway Pro (seat plus usage for one app service and a small staging service) | $20–35 | $30–60 |
| MongoDB Atlas dedicated M10 with continuous backup (price varies strongly by cloud and region; Middle East regions cost more) | $60–90 | $90–150 |
| Cloudflare | $0 (Free) | $20–25 (Pro: managed WAF rules, more custom rules) |
| Off-provider backup storage (B2/R2, a few GB) | $1–5 | $1–5 |
| Media storage / Cloudinary | $0–10 | $0–25 |
| Vercel Pro standby (optional; can be created only in a disaster) | $0 | $20 |
| Monitoring: UptimeRobot or Better Stack, Sentry (free tiers) | $0 | $0–30 |
| Transactional email (Resend free tier, or SMTP) | $0 | $0–20 |
| AI support chat (usage-based; capped by the provider budget and the app's daily limits) | owner-set cap | owner-set cap |
| Domain renewal (annual, about $20–60 per year for `.international`, spread monthly) | ~$3 | ~$3 |
| **Total (excluding AI usage)** | **≈ $85–145 / month** | **≈ $165–340 / month** |

PKR is roughly × 280 at the time of writing: about **PKR 24,000–41,000** (lean) or **PKR 46,000–95,000** (recommended) per month. Payment-gateway fees are per transaction and are not included.

## 5. Data residency (needs a decision: Q33)

Saudi PDPL and its Data Transfer Regulation (updated by SDAIA in September 2024) allow transfers outside the Kingdom under conditions: adequacy or safeguards such as SDAIA's standard contractual clauses, plus a risk assessment in some cases. **Counsel must decide** whether customer data may live in Europe, or must stay in KSA or the region. The options in order of effort:
1. App and database in Europe (Railway EU and Atlas in the same EU region), with SDAIA SCCs in place. Simplest.
2. Database in a Gulf region (Atlas on AWS Bahrain or UAE) with the app co-located on AWS. More work, better latency.
3. In-Kingdom (GCP Dammam through CNTXT, or a Saudi cloud). Highest effort.

Do not split the app and the database across continents. Every query would pay the round trip.

## 6. Migration plan (after authorization)

1. Client creates and owns the accounts: Railway workspace, Atlas organisation, Cloudflare, backup storage. The developer is invited with the least role needed.
2. Atlas: create the M10 cluster in the chosen region, turn on Cloud Backup and PITR, and **restore the current data into it** with `mongodump`/`mongorestore` during a short maintenance window. Verify with `scripts/verify-restore.mjs`.
3. Railway: create a single service from the repo, set the env vars (`.env.example` production column; `SERVE_CLIENT=1`, `COOKIE_SAMESITE=lax`, `PUBLIC_SITE_URL=https://<domain>`, `CORS_ORIGINS=https://<domain>`). Add the custom domain.
4. Cloudflare: import DNS, set up the WAF, transform rule and cache rules, then switch nameservers at the registrar.
5. Set `TRUST_PROXY_HOPS=2` and `ORIGIN_SHARED_SECRET`. Verify (Cloudflare doc §6).
6. Update the gateway webhook URLs to `https://<domain>/api/webhooks/...`.
7. Run the launch checklist. Keep the old services for 7 days, then delete them.
