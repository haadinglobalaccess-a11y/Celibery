# Domain and Registrar Protection Checklist

**Deliverable 4** · The domain (about PKR 1,000,000 in value) is the most valuable single asset. A lost domain cannot be restored from a backup.

**Rules:** the client owns the domain in their own registrar account. The domain is **never** transferred to a hosting provider for convenience. Nobody changes nameservers or registrar settings without the owner's explicit written authorization.

## A. Ownership and access (owner)
- [ ] The registrar account is in the **client's legal/business name**, not the developer's or an agency's
- [ ] WHOIS registrant organisation and email are the client's (a privacy service may hide them publicly)
- [ ] The account email is a **dedicated, company-controlled mailbox** (e.g. `domains@<company>`) with its own MFA, **not** on the domain it protects. If the domain dies, mail at that domain dies too, and so would account recovery
- [ ] The recovery email and phone are current and belong to the client
- [ ] **MFA on the registrar account**: authenticator app or hardware key, not SMS where avoidable. Recovery codes printed and kept offline
- [ ] At most 2 people have access (owner plus a named deputy). Use the registrar's sub-user or delegate feature for the developer, never a shared password
- [ ] Registrar login notifications are turned on

## B. Transfer and hijack protection
- [ ] **Registrar lock / transfer lock** ON (`clientTransferProhibited` visible in WHOIS/RDAP)
- [ ] Registry lock considered, if the registrar offers it for the TLD (extra manual verification for any change)
- [ ] The auth/EPP code is never sent by email or chat. Generate it only during an authorized transfer
- [ ] Alerts are on for any contact, nameserver or lock change

## C. Renewal
- [ ] **Auto-renew ON**
- [ ] Registered or renewed for **multiple years** (5–10 where allowed)
- [ ] A valid company payment card on file, plus a **backup card**. Card expiry is in the owner's calendar
- [ ] Domain expiry is monitored independently (section F)

## D. DNS
- [ ] Nameservers point at Cloudflare (after authorization). Cloudflare account owned by the client, with MFA
- [ ] **DNSSEC** turned on in Cloudflare, DS record at the registrar. Verify with `dig +dnssec <domain>` or dnsviz.net
- [ ] CAA record limits certificate issuance (e.g. `0 issue "letsencrypt.org"`, `0 issue "pki.goog"`). **Check which CAs Railway and Cloudflare use before adding**, or certificates will fail
- [ ] Email authentication: SPF, DKIM (from the email provider), DMARC `p=quarantine` after monitoring
- [ ] **DNS backup:** export the zone file after every change. Store it in the backup bucket and a password manager note
- [ ] No wildcard records pointing at the hosting provider (prevents subdomain takeover)
- [ ] Remove DNS records for retired services immediately (dangling-CNAME takeover)

## E. DNS migration procedure (approved changes only)
1. Export the current zone. Lower the TTL to 300 s at least 24 h before the change.
2. Recreate every record at the new DNS provider and compare record by record.
3. If DNSSEC is on: **turn it off at the registrar (remove DS) and wait out the DS TTL first**, or the domain stops resolving.
4. Switch nameservers at the registrar. Watch with `dig NS <domain> @8.8.8.8` and `@1.1.1.1`.
5. Verify the site, the API, email delivery and gateway webhooks.
6. Turn DNSSEC back on at the new provider and add the new DS record.
7. Restore normal TTLs. Export the new zone.

## F. Monitoring (independent of the host)
- [ ] Uptime monitor on `https://<domain>/api/health` (detects DNS and certificate failures from outside)
- [ ] SSL expiry alert at 21 and 7 days (UptimeRobot or Better Stack)
- [ ] Domain expiry alert at 60 and 30 days (Better Stack, or a calendar reminder plus registrar emails)
- [ ] Optional: a DNS change monitor (e.g. a scheduled `dig` that compares NS and A records)

## G. Verification record (fill in when done)

| Item | Verified by | Date | Evidence |
|---|---|---|---|
| Registrar MFA | | | screenshot of the security page |
| Transfer lock | | | RDAP output showing `clientTransferProhibited` |
| Auto-renew and card | | | screenshot |
| Expiry date | | | |
| DNSSEC | | | dnsviz result |
| Zone export stored | | | file name and location |
