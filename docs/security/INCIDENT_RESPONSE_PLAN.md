# Incident Response Plan

**Owner:** store owner (decides). **Technical lead:** developer (acts).
More detail: `SECURITY_INCIDENT_RESPONSE.md` and `docs/disaster-recovery/EMERGENCY_RECOVERY_INSTRUCTIONS.md`.

## 1. First 15 minutes, for every incident
1. **Do not delete anything.** Logs, orders and records are evidence.
2. Write down the time, what was noticed and who noticed it.
3. Contain the damage. Use the quickest switch in §3 that matches what is happening.
4. Tell the owner. Credential, payment or data incidents also go to the developer immediately.

## 2. Severity
| Level | Examples | Response |
|---|---|---|
| SEV-1 | Admin account taken over, customer data exposed, payment fraud in progress, host suspension notice | Immediately, any hour |
| SEV-2 | Spam or fake-order wave, email or WhatsApp provider warning, credential-stuffing wave | Within 2 hours |
| SEV-3 | Isolated failed attacks, a single fake order | Next working day |

## 3. Quick containment switches (no deploy needed)
| Situation | Switch |
|---|---|
| Fake COD orders or message spam | Admin → Settings → Payments: turn **COD off**. Admin → Settings → Notifications: turn off **order WhatsApp updates** and the **confirmation email** temporarily |
| Fake "paid" orders | Do not ship. Confirm every payment in the Moyasar/Tabby dashboard. Remove sandbox (AB-01) |
| AI chat abuse or cost spike | Admin → Customer Support → Settings: untick the storefront chat |
| A staff account is suspicious | Admin → Staff: deactivate it (its sessions end). Reset its password and 2FA |
| A key may have leaked | Rotate it at the provider. Update it in Admin → Settings → Integrations (or host variables). For `JWT_SECRET`, rotating signs everyone out |
| Under attack (traffic) | Cloudflare "Under Attack" mode (if enabled), or tighten limits through the host variables |

## 4. Scenario playbooks
**Message spam through orders (AB-02/03)**
1. Turn the messaging off (§3).
2. Admin → Orders: filter recent COD orders, and cancel the fake ones (stock returns).
3. Check the Resend and Meta dashboards for complaints.
4. Answer the providers honestly: what happened, what was stopped and what was changed.

**Credential stuffing**
1. Watch `auth.login_failed` and `auth.account_locked` in the logs.
2. Limits and lock-out hold the line automatically.
3. If staff accounts are targeted, require 2FA (`STAFF_MFA_REQUIRED=true`).

**Admin compromise (SEV-1)**
1. Deactivate the account.
2. Rotate `JWT_SECRET` (ends every session).
3. Change all staff passwords.
4. Rotate the payment, email, WhatsApp and AI keys.
5. Review the admin audit log (Admin → Activity) for refunds, price changes and exports.
6. Restore changed data from backup if needed.
7. Counsel decides on a PDPL breach notification to SDAIA and to customers, within the regulatory time limit.

**Hosting suspension or abuse notice**
1. Read the notice exactly: which resource, URL or traffic.
2. Do not try to hide or evade it. Fix the cause (this plan and the audit list the likely ones: messaging volume, long requests, probe-path noise).
3. Reply with the evidence and the fix, and ask for reinstatement.
4. If downtime is long, restore on the standby host (`HOSTING_ARCHITECTURE.md`).

**Data loss**
Follow `BACKUP_RECOVERY_GUIDE.md` §5.

## 5. After the incident (within 5 days)
Write up the timeline, root cause, impact (orders, customers, money), what was changed and what will prevent a repeat. Keep the write-up with the audit documents.
