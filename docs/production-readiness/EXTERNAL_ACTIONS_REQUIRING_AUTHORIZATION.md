# External Actions Requiring Explicit Authorization

None of these were done. Each needs the owner's explicit, written go-ahead (an email or a signed checklist), given separately for each item. Approval of one item does not cover the others.

| # | Action | Category | Who performs | Cost | Reversible? |
|---|---|---|---|---|---|
| A-1 | Switch production payments off the sandbox: either configure Moyasar/Tabby **live** keys, or set `ALLOW_SANDBOX_PAYMENTS=false` | Production env / payment credentials | D (keys from O) | — | Yes |
| A-2 | Set `PUBLIC_API_URL` on the current Railway API service (interim H-02 fix) | Production env | D | — | Yes |
| A-3 | Set `STAFF_MFA_REQUIRED=true` (after every staff member enrols) | Production env | D | — | Yes |
| A-4 | Create **client-owned** accounts: Railway workspace (Pro), Atlas organisation, Cloudflare, B2/R2, password manager, Sentry, uptime monitor | Purchases / accounts | O | see the cost estimate | Yes |
| A-5 | Upgrade Atlas to dedicated M10+ in the region chosen under Q33, enable Cloud Backup and PITR, termination protection | Paid service / DB | O + D | ≈ $60–150/mo | Partly |
| A-6 | Migrate data to the new cluster (maintenance window) | Production database | D | — | Yes (old cluster kept) |
| A-7 | Deploy the single-service Railway app (`SERVE_CLIENT=1`) and retire `vite preview` | Production deploy / hosting change | D | — | Yes (rollback) |
| A-8 | Add the custom domain to Cloudflare, **change nameservers at the registrar**, enable DNSSEC | DNS / registrar | O (registrar), D (Cloudflare) | $0–25/mo | Yes, with care (DNS doc §E) |
| A-9 | Registrar hardening: MFA, transfer lock, auto-renew, multi-year renewal, backup card | Registrar | O | renewal fee | Yes |
| A-10 | Cloudflare WAF, rate-limit, cache and Transform rules; `ORIGIN_SHARED_SECRET`; `TRUST_PROXY_HOPS=2`; `GEO_COUNTRY_HEADER=cf-ipcountry` | Network / production env | D | — | Yes |
| A-11 | Update the gateway webhook URLs to the custom domain | Payment configuration | D/O | — | Yes |
| A-12 | Nightly off-provider backup job (read-only DB user, write-only bucket key, age key pair) | DB access / paid storage | D (O holds the private key) | ≈ $1–5/mo | Yes |
| A-13 | Restore drill into a scratch cluster | DB | D | a few $ for hours of an M10 | Yes |
| A-14 | Rotate the credentials in the developer `.env` if that cluster is production (H-07) | DB credentials | O/D | — | — |
| A-15 | Set the AI provider monthly budget / hard limit | Paid service | O | — | Yes |
| A-16 | Vercel Pro standby project | Purchase | O | $20/mo | Yes |
| A-17 | Publish the approved legal pages (remove the draft banners) and fill in the CR/VAT/contact | Production content | Staff after counsel approval | — | Yes |
| A-18 | Search indexing: keep, or set `noindex` until launch | Production content | O | — | Yes |

O = Owner, D = Developer.
