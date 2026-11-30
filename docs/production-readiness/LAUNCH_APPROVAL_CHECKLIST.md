# Launch Approval Checklist

**Deliverable 13** · The site may take real orders only when **every box in sections 1–6 is ticked with evidence**, and the owner signs section 7.

## 1. Payments
- [ ] `GET /api/checkout/options` shows `sandbox: false` and a real `gateway`
- [ ] `GET /api/payments/sandbox/sbx_AAAAAAAA` returns 404
- [ ] Moyasar test-mode matrix run on staging: success, failure, cancel, duplicate webhook, late payment, partial and full refund (record attached)
- [ ] Tabby test-mode run (if Tabby is offered)
- [ ] Webhook URLs point at the production domain; the dashboards show 2xx deliveries
- [ ] Apple Pay domain verified on the gateway; STC Pay activated
- [ ] Orders containing "TEST payment (sandbox gateway)" reviewed and cancelled

## 2. Security
- [ ] `STAFF_MFA_REQUIRED=true`; every staff account enrolled; recovery codes stored
- [ ] MFA on the registrar, Cloudflare, Railway, Atlas, GitHub, the gateways, the email provider and the AI provider
- [ ] Former or unknown team members removed from every provider
- [ ] The developer `.env` does not point at production (H-07)
- [ ] `ORIGIN_SHARED_SECRET` set; direct origin access returns 403
- [ ] `TRUST_PROXY_HOPS` matches the topology (2 behind Cloudflare); real client IPs appear in the logs
- [ ] The AI provider has a monthly budget limit
- [ ] OWASP ZAP baseline scan on staging: no High findings open
- [ ] `npm audit` clean on the release commit

## 3. Infrastructure
- [ ] Single-origin deployment on the custom domain (`SERVE_CLIENT=1`, `COOKIE_SAMESITE=lax`)
- [ ] Sign-in works on Safari iOS, Safari macOS, and Chrome with third-party cookies blocked
- [ ] Staging environment exists with test-mode keys
- [ ] Rollback rehearsed on staging
- [ ] All accounts owned by the client

## 4. Domain and DNS ([checklist](../infrastructure/DOMAIN_PROTECTION_CHECKLIST.md) §G complete)
- [ ] Transfer lock, auto-renew, MFA, multi-year renewal
- [ ] DNSSEC valid; zone exported and stored
- [ ] SSL Labs grade A or better

## 5. Data protection
- [ ] Atlas dedicated tier with PITR; termination protection on
- [ ] Nightly off-provider encrypted backup running; heartbeat monitored
- [ ] **Restore drill recorded as `RESTORE VERIFIED`** (Atlas snapshot **and** off-provider archive)
- [ ] `CREDENTIALS_ENCRYPTION_KEY` and every env var stored in the password manager

## 6. Legal, trust and monitoring
- [ ] CR, VAT, address, email and phone are shown in the footer
- [ ] Policies approved by counsel in Arabic and English; draft banners removed
- [ ] Data-residency decision (Q33) made; transfer safeguards in place
- [ ] SBC verification complete (or counsel confirms it is not required yet)
- [ ] Monitoring activation checklist complete, with a test alert received by both people
- [ ] Emergency page filled in and printed

## 7. Sign-off

| Role | Name | Decision | Date | Signature |
|---|---|---|---|---|
| Owner | | Approve / Reject | | |
| Developer | | Technical readiness confirmed | | |
| Counsel (legal pages) | | Approved | | |

Risks accepted by the owner (list with IDs from the [readiness report](PRODUCTION_READINESS_REPORT.md)):

______________________________________________
