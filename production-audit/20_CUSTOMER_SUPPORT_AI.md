# 20 — Customer Support AI (storefront) and the dual-assistant design

CELIBERY now has **two AI assistants** that share the provider connection and nothing else:

| | AI Store Manager (doc 19) | Customer Support AI (this doc) |
|---|---|---|
| Who | Staff, in Admin → AI Store Manager | Storefront visitors (guests and signed-in customers) |
| API | `/api/admin/ai/*` (staff session + permission) | `/api/support-ai/*` (public, rate limited) |
| Tools | `server/src/modules/ai/tools.ts` — reports, orders, inventory, proposals for changes | `server/src/modules/support-ai/support.tools.ts` — read-only customer tools |
| Data | Business-wide, by staff permission | Public catalogue/policies; **only the caller's own orders** |
| Writes | Proposals applied only after staff confirmation | None (except creating a support request) |
| Storage | `aiconversations`, `aipendingactions` | `supportconversations`, `supporttickets` |
| Provider settings | `AiConfig.primary/fallback` | `AiConfig.support.primary/fallback/models` |
| On/off & limits | Settings → AI (Super Administrator) | Admin → Customer Support → Chatbot settings |

Shared: `server/src/modules/ai/engine.ts` (provider calls, fallback, health, usage) and `providers.ts`
(Gemini / OpenAI over HTTPS). Keys are the same encrypted integration credentials; usage is recorded
separately (`support:gemini`, `support:openai`).

## 1. What customers can do

- **Shopping help** — describe a need ("charger for iPhone 15", "power bank for travel") and get real
  product cards from the live catalogue: name, photo, current price (with the active currency), sale
  price, availability (*In stock / Only a few left / Out of stock* — never stock counts) and a link to
  the product page. Compare products, browse categories.
- **Store questions** — delivery, payment methods, returns, refunds, warranty, privacy, terms, contact,
  answered from the store's own settings, policy pages and FAQ. If a policy is not published, the
  assistant says so instead of inventing one.
- **Orders**
  - *Signed in:* "where is my order", recent orders, order details, tracking, return eligibility —
    for the account in the session cookie only.
  - *Guest:* order number **plus** the email or phone used at checkout. Wrong details give the same
    answer as an unknown order; after 5 failed checks in a conversation it stops trying.
- **Human help** — WhatsApp / email (only if those are set in Settings → Store and allowed in the
  chatbot settings) or a **support request** (ticket) with a reference like `SUP-100001` and a private
  link (`/:lang/support/ticket?ref=…&token=…`) to follow replies and answer back.
- **Voice** — microphone input and read-aloud replies with the browser's own speech services (Arabic,
  English, Urdu/Roman Urdu, Hindi where the browser supports them). No audio goes through our server.
- **Feedback** — 👍 / 👎 on each answer.
- Arabic (RTL) and English UI following the page language; on phones the chat is a full-screen sheet.
  The launcher sits above the WhatsApp button and loads the chat code only when used (≈5 kB gzip).

## 2. What staff get (Admin → Customer Support, `/admin/customer-support`)

- **Overview** — conversations in the last 30 days, hand-offs to a person, satisfaction (helpful %),
  open and unassigned support requests.
- **Support requests** — filter by status / assigned to me; open one to see the contact, order number,
  the AI chat that led to it, replies; reply to the customer or add an internal note; change status
  (open → pending → resolved → closed); assign to a staff member.
- **AI conversations** — all / marked not helpful / handed to a person; open one to read it with the
  data tools used for each answer (to improve products, FAQ and policies). Viewing is audited.
- **Chatbot settings** — on/off, allow guests, welcome message and support hours (AR/EN), reply
  languages, human channels, messages per conversation per day, messages per visitor per minute.
- **Settings → AI → Customer Support assistant** (Super Administrator) — primary / fallback provider
  and model per provider, separate from the Store Manager.

Permissions: viewing needs `customers:read`; replying, assigning and status changes need
`customers:read` + `orders:write`; chatbot settings need `settings:write`; provider/model needs
`payments:manage` with password re-confirmation.

## 3. Security model

- **Identity comes only from the server session.** The browser sends a message, the page language and
  an opaque random conversation token — never a customer id. Staff sessions are treated as guests.
- **Strict tool separation.** The support assistant is offered only its own tool registry; the two
  registries share no tool name, and an admin tool name requested by the model is refused ("not
  available in customer support"). A customer calling `/api/admin/*` gets 403.
- **Own data only.** Signed-in order tools filter by the session's customer id inside the database
  query; another customer's order number returns "not found". Guest lookups require a matching
  email/phone and are capped. Order answers given to the model omit address and phone.
- **Conversation tokens** are stored hashed; a conversation that belongs to a customer can't be
  continued by anyone else (they get a new conversation). Signing in or out starts a new chat.
- **Tickets**: the access token is stored hashed and shown once; internal notes are never shown to the
  customer; ticket creation is limited to 5 per hour per IP.
- **Limits**: 30 chat requests/min per IP (hard), a configurable per-minute limit, and a per-conversation
  daily cap. Each turn makes at most 4 tool steps.
- **No secrets in the browser.** Keys stay encrypted on the server; the storefront only learns whether
  the chat is on and its texts/channels (`supportChat` in `/api/settings/public`).
- Conversations are deleted automatically after 180 days.

## 4. Turning it on

1. Super Administrator: Settings → AI — make sure a Gemini or OpenAI key is saved, tested and switched
   on (same key cards as the Store Manager). Optionally pick the support provider/model.
2. Admin → Customer Support → Chatbot settings — write the welcome text and hours, choose channels,
   tick **Show the AI support chat on the storefront**, Save.
3. The launcher appears on the storefront within seconds (public settings cache).

It is **off** after deployment. Switching it off hides the launcher immediately; existing support
requests stay available to staff and customers.

## 5. Tests

- `server/tests/support-ai.test.ts` (8): off by default / enabled by settings:write only; registries
  share no tool and an admin tool is refused; customers get 403 on admin AI and support APIs; guest
  product search returns real prices/availability without stock counts; guest order lookup needs the
  matching contact, hides address/phone and is capped; signed-in customers see only their own orders
  and can't take over another customer's conversation; ticket create → token view → staff reply
  (internal note hidden) → permissions; guest access off → 401 for guests, customers still chat.
- `e2e/support-chat.spec.ts` (desktop + mobile): guest chat with product cards, availability,
  feedback, support request and token continuation (and that no customer id is sent); Arabic RTL
  panel fits the phone screen and asks guests to sign in when guest chat is off; no launcher when off;
  admin Customer Support page and the separate provider settings.

## 6. Limitations (honest)

- Answers come from an external AI model and can be wrong; the panel says so and prices/availability
  are confirmed at checkout. Review "not helpful" conversations regularly.
- Staff replies to support requests are shown on the request page; no automatic email is sent yet —
  contact customers by email/phone when they need a quick answer.
- Voice input depends on the browser (Chrome, Edge, Safari); Firefox users type instead.
- The per-minute configurable limit is counted per server instance (the hard 30/min limit is shared).

## 7. Deployment and rollback

- No new environment variables. New collections are created on first use: `supportconversations`,
  `supporttickets` (plus a `support` section in `aiconfigs`).
- Rollback: switch the chatbot off in Admin → Customer Support (instant), or revert the merge commit.
