# CELIBERY: Hosting Anti-Suspension and Script Security Audit

**Date:** 2 December 2026
**Method:** Read-only inspection. No code was changed, no script under investigation was executed, and no production setting or data was touched. Live checks were plain GET requests only. Secrets were not printed.

## 1. Summary

| Item | Result |
|---|---|
| Tracked files scanned | **644** (297 .ts, 85 .tsx, 82 .md, 71 .json, 27 .css, 12 .cjs, 9 .mjs, 6 .js, 2 .sh, plus images) |
| Packages inspected | **466** in the lockfile (122 production, 344 development). Direct dependencies: server 11 + 13 dev, client 3 + 5 dev, root 9 dev |
| Confirmed malicious files | **None found** |
| Files needing manual review | **None suspicious.** Notes on dev-only scripts are in §3 |
| Production dependency vulnerabilities | **0** (`npm audit --omit=dev`) |
| Dev-only vulnerabilities | **1**: `cross-spawn` 7.0.6 (via eslint), rated critical. Windows-only. Not shipped to the running server |
| Hosting-compatibility issues | Two MEDIUM issues and three LOW issues (§5) |

"None found" means none of the checks below found anything. It is not a guarantee that the project is free of all malware.

## 2. What was checked, and how

| Check | Method | Result |
|---|---|---|
| PHP, Python, shell, PowerShell or binaries | File-type inventory of tracked files and the working tree (excluding node_modules) | Only `loadtest/ladder.sh` and `loadtest/run-server.sh`: local load-test helpers (read; they refuse any database name without "loadtest"). No .php, .py, .exe, .dll, .jar or .htaccess files |
| `eval`, `new Function`, `vm` | Searched all source | **CLEAN.** One `new Worker(…, { eval: true })` in `server/src/lib/password-hash.ts` runs a fixed, in-file bcrypt snippet (no user input) to keep password hashing off the main thread |
| `child_process`, `exec`, `spawn` | Searched all source | **CLEAN.** Only dev tools: `scripts/dev.mjs` (starts the dev servers), `scripts/secret-scan.mjs` and one test (`git ls-files`), and `loadtest/monitor.mjs` (reads mongod CPU locally). None of these is in the production server path |
| Obfuscation and encoding | `atob`, `fromCharCode`, `\x` chains, base64 blobs, lines over 600 characters | **CLEAN.** The base64 is 1-pixel test PNGs and AES-GCM decryption of stored secrets. The long lines are compact Playwright checks in `e2e/*.check.cjs` (read; they drive a local browser against localhost) |
| Cron and background jobs | Searched for timers and cron | **Legitimate.** `server/src/jobs.ts` runs two in-process jobs (reservation release, maintenance). `/api/cron/*` requires `CRON_SECRET`, and wrong secrets are logged as security events |
| Outbound connections | Every https host in `server/src` | **All expected:** payment providers (Moyasar, Tabby), Resend, Meta/WhatsApp Graph, AI providers (Gemini, OpenAI, Anthropic, OpenRouter, Groq), currency rates (open.er-api, exchangerate-api, currency-api on jsDelivr), `api.country.is`, and YouTube/Vimeo/Facebook embeds. Custom AI endpoints are protected against SSRF (private addresses refused) |
| Redirects, injected ads, crypto-miners, phishing | Source search and bundle/host review | **CLEAN.** No miner libraries, no ad networks, no external script injection. Crawler-only rendering (`vercel.json`, `seo/bots.ts`) serves the same content to bots as to people, rendered server-side; it is not cloaking |
| Web shells, backdoors, hidden admin | Route and auth review | **CLEAN.** Admin APIs require a staff session plus per-route permissions. There are no hidden routes |
| File uploads | `media.service.ts`, `app.ts`, `storage` | **Safe.** The real file bytes are checked (not only the name). Only JPEG, PNG, WebP, AVIF, GIF, MP4 and WebM are accepted. Local media is served as inert files (CSP sandbox, `nosniff`, no dotfiles, no directory index), and nothing uploaded is ever executed |
| Hardcoded secrets | Pattern scan over all tracked files, plus `scripts/secret-scan.mjs` | **CLEAN.** The only matches are fake test values (`sk_live_abc`, `AKIAGOODKEY…`). `.env` and `.env.*` are git-ignored. Only `.env.example` is tracked |
| Dependency sources and install scripts | Lockfile analysis | **CLEAN.** Every package resolves from `registry.npmjs.org`, except the two local workspaces. Install scripts exist only in dev packages: `esbuild` (downloads its binary), `fsevents` (macOS) and `mongodb-memory-server` (downloads a test MongoDB) |
| Sensitive files reachable on the live site | GET `/.env`, `/.git/config`, `/package.json`, `/server/.env`, `/dist/server.js` and Vite `/@fs/` paths on both Railway services | **Not exposed.** The API returns 404. The storefront returns its normal index.html (the app shell) for every unknown path; no file contents leak |

## 3. Findings

### MEDIUM

**M-1: The public support chat can exceed a 120-second request limit.**
- *File:* `server/src/modules/support-ai/support.service.ts` (`MAX_SUPPORT_STEPS = 4`) with a provider timeout of 45 s (`server/src/modules/ai/llm/types.ts`) and an optional fallback provider.
- *Why it matters:* the worst case is several minutes for one request. Railway tolerates this. Hostinger's managed Node.js hosting stops requests after 120 s, so slow AI providers would leave long-held connections and 5xx errors in the logs. Today's live test showed Gemini timing out at 45 s.
- *Safe fix (needs approval):* give one chat reply a total time budget, for example 60 s. When the budget is spent, stop and return the friendly "busy" message.

**M-2: The storefront is served by `vite preview`.**
- *Where:* the Railway storefront service; `client/vite.config.ts` → `preview`.
- *Why it matters:* the Vite documentation says `vite preview` is not designed to be a production server. On Hostinger it would be a second long-running Node process sharing the plan's process and memory limits.
- *Safe fix:* the API can already serve the built storefront itself (`server/src/app.ts`, `serveClient`). That allows one Node process, one domain and no `/api` proxy. Deployment change only (owner authorization required); no code change needed.

### LOW

**L-1: `cross-spawn` 7.0.6 (dev-only, rated critical).**
- *Where:* dependency of eslint.
- *Why it matters:* the advisory is command injection when spawning Windows batch files. It is not part of the production server.
- *Safe fix:* `npm audit fix`. This changes the lockfile only and needs no major version bumps.

**L-2: Storefront `/api/*` returns 500.**
- *Where:* `client/vite.config.ts` `preview.proxy` forwards `/api` to `localhost:4000`, which does not exist on the Railway storefront service.
- *Why it matters:* scanners hitting `/api/...` on the storefront produce 500s in the logs. Real visitors are not affected, because the app calls the API domain directly.
- *Fix:* solved by M-2, or by removing the `/api` preview proxy.

**L-3: Soft 404s.**
- *Why it matters:* unknown storefront paths (including `/.env` and `/wp-admin`) return 200 with the app shell. This is harmless, but vulnerability scanners and some abuse tools count it as "responds to probe paths", and search engines see it as soft 404s.
- *Fix:* solved by M-2. Express can return a real 404 for obvious probe paths (`.env`, `.git`, `wp-*`, `*.php`).

**L-4: Local secret files.**
- *Where:* `.env` and `.env.cloudinary` exist in the working folder. They are git-ignored, so they are not in the repo.
- *Why it matters:* uploading the project folder by FTP or ZIP to a host's `public_html` would publish them.
- *Rule:* never upload `.env*`. Enter environment variables in the host's panel.

**L-5: Dev install scripts on production builds.**
- *Why it matters:* if the host runs a plain `npm install` (with dev dependencies) to build, `mongodb-memory-server` downloads a test MongoDB binary of about 100 MB. This is legitimate, but wasteful, and it can trip disk or bandwidth alarms.
- *Fix:* set `MONGOMS_DISABLE_POSTINSTALL=1` in the build environment, or build with `npm ci --omit=dev` after compiling.

### CLEAN / NO ISSUE FOUND
Malware, web shells, miners, obfuscated payloads, unexpected executables, unexpected outbound hosts, hidden redirects or ads, hardcoded production secrets, non-npm package sources, public exposure of sensitive files, unsafe upload execution and production dependency CVEs.

## 4. Resource-abuse review

| Area | State |
|---|---|
| Rate limits | Shared MongoDB-backed limiter on login, checkout, chat (per minute, per IP per day, and store-wide per day), contact and uploads |
| AI spend | Daily caps per IP and store-wide (`SUPPORT_AI_DAILY_PER_IP` 150, `SUPPORT_AI_DAILY_GLOBAL` 3000) |
| Database connections | Pool max 10, min 0 (`MONGODB_MAX_POOL_SIZE`) |
| Worker threads | 2 bcrypt workers (`PASSWORD_HASH_THREADS`). Set it to 0 on hosts that count threads as processes |
| Scheduled jobs | Two in-process timers. On hosts without always-on processes, set `DISABLE_INTERNAL_SCHEDULER=true` and call `/api/cron/*` with `CRON_SECRET` from the host's cron |
| Logging | JSON lines to stdout, with secrets redacted. No log files are written, so there is no disk build-up |
| Temporary files | None written by the server. Abandoned uploads are cleaned by the maintenance job |

## 5. Hostinger compatibility

According to Hostinger's documentation (checked 2 Dec 2026):
- Node.js/Express apps run on **Business web hosting and Cloud plans**, and on **VPS** with manual setup.
- Managed plans run each app as one Node process with shared plan limits, stop requests after **120 s**, and do **not** support inbound WebSockets or always-running background workers.
- Exact CPU, RAM and process limits per plan must be read on Hostinger's limits page before choosing a plan.

| Requirement | CELIBERY | Verdict |
|---|---|---|
| Node 20+ / Express | Node 22, Express 4 | OK (choose Node 22 in hPanel) |
| One process per app | API and storefront are two services today | Use single-service mode (M-2) |
| No background workers | In-process timers only | OK. Use external cron with `DISABLE_INTERNAL_SCHEDULER=true` if processes are recycled |
| No inbound WebSockets | None used (chat is plain HTTP) | OK |
| Request limit of 120 s | AI chat can exceed it | Fix M-1 |
| Database | MongoDB Atlas (external) | OK. Allow Hostinger's outbound IP in the Atlas network access list |
| Media storage | Must be S3-compatible (uploads are refused on non-persistent disks) | OK. Keep S3/R2 |
| Shared web hosting (Single/Premium plans) | Not supported for Node apps | **Not compatible.** Do not buy these plans for CELIBERY |
| VPS | Full control | Compatible. Run behind Nginx with PM2 or systemd, and add a firewall and OS patching |

## 6. Fixes applied
None in this phase (read-only, as requested). Proposed and awaiting approval: M-1 (chat time budget), L-1 (`npm audit fix`), L-2/L-3 (real 404s for probe paths, removing the dead `/api` preview proxy), and M-2 (deployment change).

## 7. Production readiness (security and hosting only)
- **Code and dependencies: ready.** No malicious code was found. Production dependencies have no known vulnerabilities, and abuse limits are in place.
- **For Hostinger:** apply M-1, deploy as a single service (M-2) on a Business, Cloud or VPS plan, and set the environment variables in hPanel (never upload `.env`).
- The earlier open items in `docs/production-readiness/` remain open:
  - sandbox payments switched off;
  - staff MFA enforced;
  - legal identity filled;
  - backups;
  - AI provider billing or a fallback provider.

Sources: [Hostinger: add a Node.js web app](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/), [Hostinger: Node.js hosting options](https://www.hostinger.com/support/?p=8903), [Hostinger Express.js hosting](https://www.hostinger.com/web-apps-hosting/expressjs-hosting), [Hostinger support article on limits](https://www.hostinger.com/support/?p=21141).
