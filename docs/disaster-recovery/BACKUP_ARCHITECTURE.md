# Database and Data Backup Architecture

**Deliverable 7** · **Status: NOT VERIFIED.** Production backups have never been seen and no production restore has been tested (H-06). Backup protection is **not** complete until a restore drill in §6 is recorded as `RESTORE VERIFIED`.

## 1. What must be protected

| Data | Where | Criticality |
|---|---|---|
| Orders, payments, refunds ledger, inventory movements | MongoDB | **Critical** (money and legal records) |
| Customers, addresses, sessions, support tickets | MongoDB | Critical (personal data) |
| Products, categories, content, FAQ, blog, settings, roles, staff | MongoDB | High |
| Encrypted integration credentials (gateway, SMTP, AI keys, 2FA secrets) | MongoDB, **readable only with `CREDENTIALS_ENCRYPTION_KEY`** | High |
| Product images and videos | S3-compatible storage / Cloudinary | High |
| Application code and configuration | GitHub repository | High (already off-provider) |
| Environment variables / secrets | Railway variables | **Critical**. Also keep them in a password manager |
| DNS zone | Cloudflare | Medium (export file) |

## 2. 3-2-1 design

| Copy | Media / location | Owner | Frequency | Retention |
|---|---|---|---|---|
| **1. Live** | Atlas replica set (3 nodes) | Client Atlas org | — | — |
| **2. Provider backup** | Atlas Cloud Backup with **continuous backup (PITR)** on a dedicated M10+ cluster | Client Atlas org | Continuous; snapshots every 6 h | PITR window 7 days. Daily 7 d, weekly 4 w, monthly 12 m |
| **3. Independent off-provider copy** | Encrypted `mongodump` archive in **Backblaze B2 or Cloudflare R2, in a separate account**, bucket with **Object Lock (compliance mode) / versioning** | Client (separate login, MFA) | Nightly | 30 daily, 12 monthly |
| Media copy | Bucket replication or nightly `rclone sync` to the same off-provider account | Client | Nightly | Versioned, 30 days |
| Secrets | Password manager (1Password/Bitwarden business vault): every production env var, `CREDENTIALS_ENCRYPTION_KEY` (current and previous), registrar and Cloudflare recovery codes | Owner and deputy | On change | Permanent |

The **two different providers** (Atlas and B2/R2) and **two different accounts** mean that a suspension, a compromised hosting account or ransomware cannot delete every copy. Object Lock stops even a stolen backup credential from deleting archives.

> MongoDB's documentation states that **Flex clusters have no continuous backup or point-in-time restore and take one fixed daily snapshot.** That is not enough for an order database: use a dedicated tier.

## 3. RPO / RTO targets

| Scenario | RPO (max. data loss) | RTO (time to restore service) |
|---|---|---|
| Accidental deletion / bad migration (PITR available) | ≈ 1 minute | 1–2 h |
| Atlas cluster failure (replica set) | 0 (automatic failover) | minutes |
| Loss of the Atlas account / organisation | ≤ 24 h (nightly off-provider dump) | 4–8 h |
| Hosting (Railway) suspension | 0 (database unaffected) | 1–2 h (Vercel standby) |

These are **targets**. The real values are measured in the restore drill.

## 4. Nightly off-provider backup job (to set up, after authorization)

Run it **outside Railway**, e.g. a scheduled GitHub Actions workflow in a **private, client-owned repository**, or a small VM. Requirements:
- A **read-only Atlas database user** (`backup` role or `read` on the database) used only for this job, with the Atlas IP access list restricted where possible.
- Encryption with **[age](https://age-encryption.org)** to a **public key**. The private key lives only in the password manager, so the job and the bucket can never decrypt.
- A bucket key with **write-only** permission (no delete). Object Lock on the bucket.

```bash
set -euo pipefail
STAMP=$(date -u +%Y-%m-%dT%H%M%SZ)
mongodump --uri="$MONGODB_BACKUP_URI" --db=celibery --archive --gzip \
  | age -r "$AGE_RECIPIENT" > "celibery-$STAMP.archive.gz.age"
SOURCE_URI="$MONGODB_BACKUP_URI" SOURCE_DB=celibery node scripts/verify-restore.mjs manifest > "manifest-$STAMP.json"
sha256sum "celibery-$STAMP.archive.gz.age" > "celibery-$STAMP.sha256"
rclone copy . "b2:celibery-backups/db/$STAMP/" --include "*$STAMP*"
curl -fsS "$HEARTBEAT_URL" >/dev/null   # success heartbeat only (monitoring doc §1)
```

A missed heartbeat alerts the owner and the developer within 26 h.

## 5. Protection against accidental deletion
- Atlas: **termination protection ON**; least-privilege database users (the app user has `readWrite` on its own database only; no `dbAdmin`/`atlasAdmin` for the app).
- Atlas network access: Railway has no fixed egress IPs on all plans. If an IP allow-list is not possible, keep `0.0.0.0/0` **only** with a strong (32+ char) password, TLS (enforced by `mongodb+srv`), and a separate user per environment. Turn on Railway static outbound IPs (if available on the plan) and allow-list them.
- Separate users and clusters for production, staging and development. **H-07: the developer `.env` must not point at production.**
- Migrations: `npm run migrate` is additive. Before any migration in production: take an on-demand snapshot, run on staging first, and record the PITR timestamp.
- Admin deletions of products and content are soft where possible. Orders are never hard-deleted by the application.

## 6. Restore drill (required before launch, then quarterly)
1. Note the time. In Atlas, **restore the latest snapshot (or a PITR timestamp) into a NEW cluster**. **Never restore over production.**
2. Run `node scripts/verify-restore.mjs verify manifest.json` with `TARGET_URI` set to the new cluster. Expect `RESTORE VERIFIED` (exit 0).
3. Off-provider copy: download one nightly archive, `age -d -i key.txt … | mongorestore --archive --gzip --uri=<scratch cluster>`, then verify it against that night's manifest.
4. Point a **staging** deployment at the restored cluster (same `CREDENTIALS_ENCRYPTION_KEY`) and check: admin sign-in, an order page, gateway credentials readable in Admin → Settings.
5. Record the result in the table below, then **delete the scratch cluster**.

| Date | Source (snapshot / PITR / off-provider) | Snapshot age = RPO | Duration = RTO | Result | By |
|---|---|---|---|---|---|
| | | | | | |

The earlier local synthetic drill (13 Nov, `scripts/verify-restore.mjs`) proved the verifier works. It says **nothing** about production backups.
