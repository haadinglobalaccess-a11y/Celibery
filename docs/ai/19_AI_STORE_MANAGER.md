# 19 — AI Store Manager (29 Nov 2026)

An assistant inside the Admin Dashboard that answers business questions from the store's live data, draws reports (KPIs, charts, tables), accepts voice, and carries out administrative changes after the staff member confirms them.

## 1. What staff can do
- **Ask, in text or voice** (Arabic, English, Roman Urdu/Hindi), questions such as:
  - "How much did we sell today?"
  - "Show me this month's sales"
  - "Compare it with last month"
  - "Which top sellers need restocking?"
  - "How is my store performing?"
  - "Show pending orders"
- **Get reports built from real data:**
  - KPI cards with the change against the previous period;
  - daily revenue line chart (current vs previous);
  - best-selling products, categories, order statuses and payment methods as bar charts;
  - tables with links to the matching admin page;
  - alerts.
- **Have changes proposed:**
  - change a product price;
  - activate, draft or archive a product;
  - set stock;
  - create a discount code;
  - switch an offer on or off;
  - move an order to a new status.

  Each appears as a card. Nothing changes until the staff member presses **Confirm**. High-risk changes (cancel or return an order, archive a product) also need the password (+2FA) re-entered.
- **Keep conversations:** a sidebar with search, open, continue and delete. Each staff member sees only their own conversations.
- **Listen to replies:** optional read-aloud, with a stop button.

**Deliberately not available through the AI:** refunds, deleting products, payment or staff settings. Refunds have their own step-up flow on the order page, and the assistant points there.

## 2. Architecture
```
Admin (React, lazy chunk 7.4 KB gz)                 Server (Express)                        Provider
AIStoreManager ── POST /api/admin/ai/chat ──► ai.routes ─► ai.service (orchestrator) ─► Gemini / OpenAI
     ▲   Blocks (KPIs, SVG charts, tables)               │   ▲  up to 6 tool steps         (HTTPS, server only)
     │   ActionCard ─ POST /actions/:id/confirm ──►      │   │
     │                                                   ▼   │
     └──────────── report blocks + proposals ◄──── tools.ts (zod-validated, permission-checked,
                                                       audited) ─► existing services: analytics.service,
                                                       products.service (updateProduct, adjustStock),
                                                       order.service (transitionOrder), Discount model
```

| Layer | Files |
|---|---|
| Providers (no SDK; HTTPS adapters; error classification auth/quota/unavailable/bad_request; secret scrubbing) | `server/src/modules/ai/providers.ts` |
| Periods (Riyadh calendar days, like-for-like comparisons) | `server/src/modules/ai/periods.ts` |
| Tools: 10 read, 6 write | `server/src/modules/ai/tools.ts` |
| Orchestrator (tool loop, fallback, history, limits, usage, health, confirmation) | `server/src/modules/ai/ai.service.ts` |
| Routes (`/api/admin/ai/*`) | `server/src/modules/ai/ai.routes.ts`, mounted in `server/src/modules/admin/index.ts` |
| Models: AiConfig, AiConversation, AiPendingAction (TTL), AiUsage, AiUserDay | `server/src/models/Ai.ts` |
| Provider keys (encrypted, masked, verified, switch on/off): providers `gemini` and `openai` added to the existing credential store | `server/src/integrations/credentials/definitions.ts`, verifiers in `server/src/modules/admin/integrations.routes.ts` |
| Page, report blocks, voice | `client/src/admin/ai/AIStoreManager.tsx`, `Blocks.tsx`, `voice.ts`, `ai.css` |
| Settings → AI Store Manager | `client/src/admin/ai/AiSettings.tsx`, `client/src/admin/pages/Settings.tsx` |
| Navigation, route, icon, labels (EN/AR) | `client/src/admin/AdminApp.tsx`, `icons.tsx`, `i18n.tsx` |

**Tools.**
- Read:
  - `get_sales_report`, `compare_periods`, `store_health`;
  - `list_orders`, `get_order`;
  - `search_products`, `inventory_report`, `top_products_with_stock`;
  - `customer_insights`, `offers_report`.
- Write (proposal → confirmation):
  - `update_product_price`, `update_product_status`, `set_product_stock`;
  - `create_discount_code`, `set_discount_active`;
  - `update_order_status`.

Every figure comes from `admin/analytics.service.ts`, the same definition the dashboard, reports and CSV exports use (paid orders, net revenue = collected − refunds, Riyadh days). Metrics the store does not record are stated as unavailable, never estimated: page views, conversion, cost and margin, stock valuation.

## 3. Setting up a provider (Super Administrator)
1. **Get a key.**
   - Google AI Studio → *Get API key* (`AIza…`); or
   - platform.openai.com → *API keys* (`sk-…`).
2. **Save it.** Admin → **Settings → AI Store Manager** → card *Google Gemini* or *OpenAI* → paste the key. Optionally set the model:
   - Gemini default: `gemini-2.5-flash`;
   - OpenAI default: `gpt-4o-mini`;
   - the model must support function/tool calling.
   Then press **Save**.
3. Press **Test connection**. This is a read-only call to the provider; it checks the key and the model.
4. Press **Enable**. It is only possible after a successful test.
5. In the *AI Store Manager* panel above: tick **enabled**, choose the **primary** and optionally a **fallback** provider, set the **daily limit** per staff member, then **Save**. Enabling is refused if the primary provider is not ready.
6. **Replacing an expired key:** paste the new key on the same card, **Test connection**, done. No code, no `.env` edit, no redeploy.

**Who can use the assistant:** staff with `reports:read`, `orders:read` or `products:read`. Each tool additionally needs its own permission. For example, a Content Manager can search products but is offered no sales or price-change tools.

## 4. Security
| Requirement | Implementation |
|---|---|
| Keys never in code / `.env` | Managed only from the dashboard. Stored AES-256-GCM encrypted with `CREDENTIALS_ENCRYPTION_KEY` (deployment secret, never in the database), with the existing key-ring rotation (`npm run migrate -- --reencrypt`) |
| Keys never exposed | API returns masked value + fingerprint only. No key in browser, `localStorage`, logs or error messages (`scrubSecrets`). Provider calls happen only on the server |
| Configuration restricted | `payments:manage` (Super Administrator) + step-up re-authentication for writes |
| No raw database access | The model can only call the 16 tools. Arguments are zod-validated (model output treated as untrusted); unknown tools are refused |
| Server-side authorisation | Tools offered = tools the staff member may use. Permission checked again at execution and again at confirmation (a role change in between is honoured) |
| Writes need confirmation | Proposals stored as `AiPendingAction` (15-min expiry, TTL clean-up). Only the proposer can confirm. Atomic claim = runs at most once. High risk needs recent password (+2FA) |
| Existing business rules | Writes call `updateProduct`, `adjustStock` (ledger, no negative stock, bundle rules), `transitionOrder` (valid transitions, payment required, stock release), `discountInput` validation |
| Audit trail | `ai_read`, `ai_propose`, `ai_confirm`, `ai_cancel`, `ai_denied`, `ai_config` entries, plus the normal `update` / `stock_adjust` / `status` / `create` entries marked "via AI Store Manager" |
| Privacy | Customer names, emails, phones, addresses and notes are never sent to the provider (customers appear as "Customer 1…"). Tables may show names in the browser to staff with `customers:read` |
| Prompt injection | Store text in tool results is labelled as data in the system prompt. More importantly, nothing changes without the staff member's confirmation and server-side permission checks |
| Rate and cost control | 20 chat requests/min per staff member; configurable daily limit; 6 tool steps per question; 12 history messages; 45 s provider timeout; token usage recorded per day |
| Isolation | Conversations and proposals are queried by owner; other staff get 404 |
| Storefront unaffected | AI is a separate lazy admin chunk. The storefront bundle is unchanged (216.57 KB) |

## 5. Failure handling
- **Key invalid or expired, quota reached, provider down or slow:** the call is classified, recorded as provider health (shown in Settings), and the **fallback provider** is tried.
- **Every provider fails:** the admin sees a clear message with each provider's reason, e.g. "API key rejected (invalid, expired or revoked) — replace it in Settings → AI". The page also shows a provider-problem banner.
- **AI switched off or no provider ready:** the page says so and links to Settings → AI (for staff who can configure it).

## 6. Tests
| Suite | Result |
|---|---|
| `server/tests/ai.test.ts` (new) | **13 / 13 passed**. Covers provider request formats and parsing, error classification and secret scrubbing, Riyadh periods, keys encrypted and never returned, admin-only configuration, enable refused without a ready provider, KPI values equal `analytics()` on real fixtures, no customer email/phone/address in any provider request, follow-up context, tool filtering and forced-call refusal, confirmation (only owner, once, audited), high-risk step-up, fallback on rejected key with health recorded, all-providers-down error, switched-off error |
| `e2e/ai-store-manager.spec.ts` (new) | **2 / 2 passed**: switched-off page → Settings → AI with key cards; chat rendering of KPIs, line chart, bars, table, rich text and a confirmation card that applies only on Confirm |
| Full regression | See the run recorded in §8 |

## 7. Limitations (honest)
- **Not tested against a live provider.** No Gemini or OpenAI key was available in this environment. Requests follow each provider's public REST API, and tests mock the HTTP layer. Run "Test connection" and a few questions after adding a real key.
- **Voice:**
  - Input uses the browser's speech recognition: Chrome, Edge and Safari, not Firefox. The page says so when it is unsupported.
  - Recognition quality for Roman Urdu depends on the browser.
  - Read-aloud uses the voices installed on the device.
- **No streaming:** replies arrive complete; a typing indicator shows while the server works.
- **Cost:** token counts are shown, but money cost is not computed, because prices vary by plan and model. Check the provider's billing page.
- **Not tracked by the store, so not reported:** product views, conversion and add-to-cart, product cost and margin, stock valuation, marketing attribution beyond discount codes.

## 8. Deployment
- **No new environment variables.** `CREDENTIALS_ENCRYPTION_KEY` (already required for payment credentials) must be set; without it keys cannot be stored.
- **Deploy:** merge to `main`. Railway rebuilds both services. MongoDB collections are created on first use (`aiconfigs`, `aiconversations`, `aipendingactions`, `aiusages`, `aiuserdays`).
- **After deploy:** follow §3 to add a key and switch the assistant on. It stays **off** until a Super Administrator enables it.
- **Rollback:**
  - switch the assistant off in Settings (instant, no deploy); or
  - revert the merge commit and push.

  Stored conversations and keys are untouched by either.
