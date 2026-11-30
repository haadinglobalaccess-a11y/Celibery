# Emergency Recovery Instructions (one page)

**Deliverable 14** · Print this page and keep a copy offline. Fill in the blanks. **Never write passwords here**; they live in the password manager.

## Who to call

| Role | Name | Phone / WhatsApp | Email (not on the store's domain) |
|---|---|---|---|
| Owner | | | |
| Deputy owner | | | |
| Developer | | | |
| Legal counsel (data breach) | | | |

| Provider | Account owner | Support link / phone | Account ID |
|---|---|---|---|
| Domain registrar | | | |
| Cloudflare | | dash.cloudflare.com → Support | |
| Railway | | station.railway.com / support | |
| MongoDB Atlas | | cloud.mongodb.com → Support | |
| Backup storage (B2/R2) | | | |
| Vercel (standby) | | | |
| Moyasar / Tabby | | | |

**Password manager vault name:** ______ · **Who can open it:** ______

## First 15 minutes: any outage
1. **Is it only you?** Check the uptime monitor and open the site on mobile data.
2. **What is down?** `https://<domain>/api/health`:
   - **200**: the app and DB are fine. Look at the specific feature, or Cloudflare.
   - **503**: the database is unreachable. Check the Atlas status and alerts.
   - **No answer / Cloudflare error 52x**: the hosting is down. Check the Railway status and email.
   - **DNS error / certificate warning**: domain, DNS or SSL. Check the registrar and Cloudflare.
3. Check email for provider notices (suspension, billing, abuse).
4. Tell customers: Admin → Settings → Announcement bar, and a WhatsApp status message.
5. Open the matching row in [DISASTER_RECOVERY_PLAN.md](DISASTER_RECOVERY_PLAN.md).

## Payments failing
Admin → Settings → Payments → switch the failing method off. Do **not** ship any order whose history says "payment review" or "TEST payment".

## Suspected hack
1. Admin → Staff: disable unknown or compromised accounts.
2. Developer: rotate `JWT_SECRET` (signs everyone out), the DB password, gateway, SMTP and AI keys, and `CRON_SECRET`.
3. Change the provider passwords and check MFA on: registrar, Cloudflare, Railway, Atlas, GitHub.
4. **Do not delete logs or data.** Preserve the evidence.
5. Call counsel: PDPL breach notification may be required.

## Restore data
**Never restore over production.** Restore into a new cluster, verify (`scripts/verify-restore.mjs`), then switch. Details: [BACKUP_ARCHITECTURE.md §6](BACKUP_ARCHITECTURE.md).

## Roll back a bad release
Railway → service → Deployments → previous successful deployment → **Redeploy**.

## Move to the standby host
[DISASTER_RECOVERY_PLAN.md, "Secondary hosting deployment"](DISASTER_RECOVERY_PLAN.md). The domain and DNS stay where they are; only the Cloudflare CNAME target changes.
