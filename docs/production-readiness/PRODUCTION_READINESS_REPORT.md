# Production Readiness Report

**Date:** 30 November 2026 · **Deliverables 10 and 11**

## Verdict: **NOT PRODUCTION-READY**

The **code** meets the security bar: no open critical or high code vulnerability, 0 dependency advisories, and the full server test suite passes. The **operation** does not. Launch acceptance needs owner actions that no code change can replace.

## Acceptance criteria (from the brief)

| Criterion | Status | Evidence / what is missing |
|---|---|---|
| No unresolved critical security vulnerability | **FAIL** | C-01: the sandbox payment simulator is enabled in production (configuration, owner decision). Fix: real gateway or `ALLOW_SANDBOX_PAYMENTS=false` |
| High-risk issues fixed or formally accepted | **PARTIAL** | Code highs fixed (H-01, H-02 in code, M-01). Open: H-03 topology, H-04 MFA, H-05 legal, H-06 backups, H-07 dev DB, H-08 gateway test |
| Hosting policies reviewed | **DONE** (documented) | [Suspension risk register](../security/SUSPENSION_RISK_REGISTER.md). The owner must read the current ToS/AUP of each provider before signing up |
| Domain protection verified | **NOT VERIFIED** | No registrar access. [Checklist](../infrastructure/DOMAIN_PROTECTION_CHECKLIST.md) §G to complete |
| MFA for privileged accounts | **NOT VERIFIED** | App: set `STAFF_MFA_REQUIRED=true` after staff enrol. Providers: registrar, Cloudflare, Railway, Atlas, GitHub, gateways |
| Payment verification secure | **PASS (code) / NOT VERIFIED (live)** | Server-side verification, HMAC webhooks, idempotency, amount reconciliation. Gateways untested with real test keys (H-08) |
| Database access restricted | **NOT VERIFIED** | Atlas users, network access and separate environments not seen. H-07 still open |
| Independent backups exist | **FAIL** | None set up. [Backup architecture](../disaster-recovery/BACKUP_ARCHITECTURE.md) |
| Backup restoration test succeeds | **FAIL** | Never done on production data |
| Legal pages accurate and published | **FAIL** | Drafts; CR/VAT/contact blank. [Compliance checklist](../compliance/LEGAL_PAGES_AND_PDPL_CHECKLIST.md) |
| Monitoring active | **FAIL** | [Monitoring configuration](../infrastructure/MONITORING_CONFIGURATION.md) not activated |
| Recovery documentation complete | **DONE** | [DR plan](../disaster-recovery/DISASTER_RECOVERY_PLAN.md), [emergency page](../disaster-recovery/EMERGENCY_RECOVERY_INSTRUCTIONS.md). **Not yet rehearsed** |
| Production deployment authorized | **NO** | Nothing was deployed in this audit |

## Phase 12 testing status

| Test | Status |
|---|---|
| Dependency audit | PASS: `npm audit` 0 vulnerabilities (30 Nov) |
| Secret scan (tracked files) | PASS |
| Typecheck and lint | PASS |
| Authentication / authorization / API security tests | PASS: full server suite after all changes on 30 Nov, **56 files / 530 tests**. Includes a bare-header webhook suite and the new N-01 and origin-protection tests |
| Payment workflow, duplicate callbacks, failed and abandoned payments | PASS against the simulator and mocked gateways. **Real test-mode gateways: NOT DONE** |
| Webhook signature verification | PASS (unit and integration) |
| Browser E2E (checkout, admin, mobile, accessibility) | Existing Playwright suite in CI. Not re-run in this audit; changes were server-side plus one checkout link |
| Security vulnerability scanning (DAST) | NOT DONE. Run OWASP ZAP baseline against **staging** only |
| Backup / database recovery testing | NOT DONE (needs Atlas access) |
| DNS and SSL testing | NOT DONE (no custom domain yet) |
| Performance and load testing | Earlier laptop-only results (13 Nov). **Needs a staging load test from the region** |
| Mobile checkout on real Safari iOS | NOT DONE. Expected to fail sign-in until H-03 is fixed |
| Deployment rollback | NOT DONE. Rehearse on staging |

No real customer payment data was used in any test.

## Remaining risks and limitations (deliverable 11)

| Risk | Severity now | Mitigation | Residual after mitigation |
|---|---|---|---|
| Free orders via the sandbox (C-01) | Critical | Turn the sandbox off | None |
| Safari/iOS sign-in failure (H-03) | High | Single origin on a custom domain | Low |
| Admin takeover via phished password (H-04) | High | Enforce staff MFA, provider MFA | Low |
| Data loss (H-06) | High | 3-2-1 backups plus a restore drill | Low (RPO about 1 min to 24 h) |
| Regulatory action / customer distrust (H-05) | High | Legal identity, approved policies, SBC | Low |
| Hosting suspension | Medium | Policy hygiene, client-owned accounts, independent domain, DNS and backups, standby host | **Cannot be eliminated.** Downtime of 1–8 h is possible |
| DDoS / bot floods | Medium | Cloudflare plus the app's rate limits | Low–medium |
| AI chat cost abuse | Medium → Low (fixed in code) | Daily caps plus a provider budget | Low |
| Cross-border data transfer (PDPL) | Medium | Counsel decision, SCCs, region choice | Depends on the decision |
| Third-party provider outages (gateway, email, AI) | Medium | Methods can be switched off; email queue with retries; AI is optional | Low |
| Account lockout by a third party (M-06) | Low | Alert on staff lockouts | Accepted |
| Guest order tokens in URLs (L-05) | Low | Strict Referrer-Policy and CSP | Accepted |
| No automated failover | Info | Documented manual switch | Accepted (cost/complexity) |

**Nothing here guarantees zero attacks, zero suspension or zero data loss.** The design aims at prevention, fast detection and tested recovery.
