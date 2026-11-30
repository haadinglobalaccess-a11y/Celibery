# Monitoring and Incident Detection Configuration

**Deliverable 9** · Builds on [docs/MONITORING.md](../MONITORING.md) (Sentry and uptime set-up steps).
**Principle:** critical alerts must reach a person **even when the website, the host and the domain are down.** All monitors below run outside Railway, and alert by email to a mailbox **not** on the store's domain, plus mobile push.

**Status:** the code hooks exist. **None of the monitors are active yet** (M-02).

## 1. What is monitored

| Signal | Tool (free tier is enough at launch) | Check / trigger | Alert to |
|---|---|---|---|
| Website availability | UptimeRobot or Better Stack | `GET https://<domain>/ar` every 1–5 min, expect 200 | Owner, developer (push and email) |
| API and DB health | same | `GET /api/health`: 200 = app and DB OK, **503 = database down** | Owner, developer |
| Liveness | same | `GET /api/health/live` | Developer |
| SSL expiry | same | 21 / 7 days before | Owner, developer |
| Domain expiry | Better Stack domain monitor, or calendar | 60 / 30 days | Owner |
| DNS availability | Uptime check by hostname (fails on DNS errors), optional DNS monitor | NS/A record change | Owner |
| CPU / memory / disk | Railway service metrics and usage alerts; Atlas alerts | Atlas: CPU > 80 %, disk > 80 %, connections > 80 %, replication lag | Developer |
| App errors (500s) | Sentry (`SENTRY_DSN`, `VITE_SENTRY_DSN`) | New issue; more than 10 events in 5 min | Developer |
| Payment errors | Sentry (all `logger.error` lines are reported: amount mismatch, duplicate payment, refund failure) | Any | Owner, developer |
| Suspicious logins | Log drain → alert rule on `security:auth.login_failed` (many from one IP), `security:auth.account_locked` (staff) | 20 in 10 min / any staff lock | Developer |
| Admin account changes | Admin audit log; log alert on `security:mfa.disabled`, `mfa.reset_by_admin`, `staff.privilege_blocked` | Any | Owner |
| Unusual API activity | `security:rate_limit.exceeded` bursts; Cloudflare Security Events; `security:origin.direct_access`; `security:support.verify_limited` | Spike above baseline | Developer |
| Webhook tampering | `security:webhook.bad_signature` | Any | Developer |
| AI spend | AI provider console budget alert; Admin → AI usage | 50 % / 90 % of the monthly budget | Owner |
| Backup failures | The backup job sends a heartbeat to Healthchecks.io (or Better Stack heartbeat) **only on success** | Heartbeat missed for more than 26 h | Owner, developer |
| Deployment failures | Railway deploy notifications (email); GitHub Actions failure email | Any | Developer |
| Provider abuse / suspension notices | The account email of every provider (Railway, Atlas, Cloudflare, registrar, gateways) goes to a monitored shared mailbox, with a forwarding rule to the owner's phone | Any email from abuse/trust-and-safety/billing | Owner |

## 2. Log forwarding (needed for the security alerts)
Railway keeps logs for a limited time. Forward them to a log service with alerting (Better Stack Logs, Axiom, or Grafana Cloud, all with free tiers). Security events are one JSON line each with `"security": true` and `event: "<name>"`, so a filter such as `security=true AND event="auth.account_locked"` is enough. Secrets and tokens are already redacted (`lib/redact.ts`).

## 3. Optional metrics
Set `METRICS_TOKEN` to enable `GET /api/health/metrics` (memory, DB pool, latency) for a monitor that sends `Authorization: Bearer <token>`.

## 4. Incident response
Use [docs/security/SECURITY_INCIDENT_RESPONSE.md](../security/SECURITY_INCIDENT_RESPONSE.md) for security incidents and the [Disaster Recovery Plan](../disaster-recovery/DISASTER_RECOVERY_PLAN.md) for outages. Severity:

| Level | Example | Response |
|---|---|---|
| SEV-1 | Site down, payments failing, data breach suspected, suspension | Owner and developer immediately, any hour |
| SEV-2 | One feature broken (e.g. email), error spike | Same business day |
| SEV-3 | Single error, slow page | Next working day |

## 5. Activation checklist
- [ ] Sentry project created; `SENTRY_DSN` and `VITE_SENTRY_DSN` set; storefront rebuilt; test event received
- [ ] Uptime monitors: `/ar`, `/api/health`, SSL, domain expiry
- [ ] Log drain plus 6 security alert rules (section 1)
- [ ] Atlas alerts (CPU, disk, connections, backup failure)
- [ ] Railway usage alert
- [ ] AI provider budget alert
- [ ] Backup heartbeat
- [ ] Alert test: stop the staging service and confirm both people get the alert within 5 minutes
