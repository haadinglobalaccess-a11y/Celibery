# Backup and Recovery Guide

**Status (2 Dec 2026): no verified backup exists.** This could not be checked from the code. The owner must confirm the Atlas settings. The architecture is in `docs/disaster-recovery/BACKUP_ARCHITECTURE.md`. This guide is the practical procedure.

## 1. What must be protected
- **MongoDB:** orders, payments, refunds, customers, products, settings, encrypted integration keys, and the audit log.
- **Media:** S3/R2 bucket (product images and videos).
- **Secrets:** host variables `JWT_SECRET`, `CREDENTIALS_ENCRYPTION_KEY`, `CRON_SECRET`, `MONGODB_URI`.
  - **Without `CREDENTIALS_ENCRYPTION_KEY`, the restored integration keys cannot be decrypted.** Store a copy in a password manager.

## 2. Backup layers (owner approval and paid services)
| Layer | How | Retention |
|---|---|---|
| A. Atlas continuous backup (point-in-time) | Atlas M10 or higher → Backup → Continuous Cloud Backup | 7 days of point-in-time, plus daily snapshots for 30 days |
| B. Off-provider copy | Weekly `mongodump --gzip --archive` to a separate R2 or B2 bucket with object lock or versioning. Write-only credentials | 12 weeks |
| C. Media | Bucket versioning on, or a weekly sync to a second bucket | 30 days of versions |
| D. Secrets | Password manager entry, owner-only | Always current |

A free or shared Atlas tier has no continuous backup. Layer B is then the only backup, so run it daily.

## 3. Taking a manual backup (safe and read-only on production)
```bash
# On a trusted machine. The URI comes from the password manager and is never pasted into chat or logs.
mongodump --uri "$MONGODB_URI" --gzip --archive=celibery-$(date +%F).archive.gz
SOURCE_URI="$MONGODB_URI" SOURCE_DB=celibery node scripts/verify-restore.mjs manifest > manifest-$(date +%F).json
```
Upload both files to the backup bucket. Do not keep them on a laptop.

## 4. Restore drill (monthly): **only into an isolated test database**
1. Create a separate Atlas project or cluster (or a local `mongod`). **Never point a restore at production.**
2. `mongorestore --uri "$TEST_URI" --gzip --archive=<file> --nsFrom 'celibery.*' --nsTo 'celibery_restore.*'`
3. `TARGET_URI="$TEST_URI" TARGET_DB=celibery_restore node scripts/verify-restore.mjs verify manifest-<date>.json`
   - Exit 0 means the restored copy is identical (counts plus a SHA-256 per collection).
4. Start a local API against the restored copy (`MONGODB_DB_NAME=celibery_restore`) and sign in to Admin. Open a few orders.
5. Record the date, the backup used, the result and the time taken. Then delete the test copy.

## 5. Real recovery (production)
1. Announce maintenance (Admin → Settings → Announcement bar), or stop the API service.
2. Choose the restore point. For accidental deletion, use the point-in-time just before the deletion.
3. **Restore into a new database first**, verify it (§4, steps 3–4), and only then switch `MONGODB_URI`/`MONGODB_DB_NAME` to it. Never restore on top of the live database.
4. Restart. Run the §3 checks in `PRODUCTION_SECURITY_CHECKLIST.md`.
5. Payments made after the restore point: reconcile them from the Moyasar and Tabby dashboards (Admin → Orders → verify payment).

## 6. Protection against deletion and compromise
- Production database user: read/write on the `celibery` database only; not an Atlas admin.
- A separate backup user: read-only.
- Atlas project: 2FA on every login; network access limited to the host's outbound IPs where possible.
- Backup bucket: object lock or versioning. Credentials that can write but not delete.
- After a credential compromise: rotate the database password, create a new backup user, and confirm that the last backups are intact before trusting them.
