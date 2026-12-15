# Payment gateway configuration (MyFatoorah, Moyasar, Tabby)

## Before anything: the encryption key (developer)

Credentials typed in the admin are encrypted with AES-256-GCM using `CREDENTIALS_ENCRYPTION_KEY`, which lives only in the hosting provider's secret settings — never in the database or Git.

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Set it in Vercel → Settings → Environment Variables (Production and Preview) and redeploy. Without it, production refuses to store credentials (development uses a built-in, clearly insecure key). Losing the key only means re-entering the credentials.

Rotation: set the new key as `CREDENTIALS_ENCRYPTION_KEY`, put the old one in `CREDENTIALS_ENCRYPTION_KEY_PREVIOUS`, deploy, run `npm run migrate -- --reencrypt`, then remove the previous key.

## Who can do it

Only roles with **payments:manage** (Super Administrator by default). Everyone else sees that the section is restricted. Secrets are never shown again after saving — only a masked preview (`sk_test_••••••••9f3a`) — and the API never returns them. The Activity log records which fields changed, never their values.

## Steps (Admin → Settings → Payments)

1. Choose the **Test credentials** tab of the gateway and paste the test keys:
   - Moyasar: publishable key `pk_test_…`, secret key `sk_test_…`, webhook shared secret (the "secret token" you set on the webhook in the Moyasar dashboard).
   - Tabby: public key, secret key, merchant code (Saudi store), webhook header secret.
   A live key in the test slot (or the reverse) is refused.
2. **Save**, then **Test connection**. This makes a read-only call to the gateway (no money moves). Tabby's merchant code is confirmed only at the first test checkout.
3. **Enable in test mode**. Customers now see the methods ticked in "Payment methods offered at checkout".
4. Register webhooks in the gateway dashboards:
   - Moyasar → `https://<your-domain>/api/webhooks/moyasar` with the same secret token.
   - Tabby → `https://<your-domain>/api/webhooks/tabby`, header `X-Celibery-Webhook-Secret: <webhook header secret>`.
5. Place a full test order, pay, refund part of it, and check the order and refund ledger. Apple Pay needs domain verification in the Moyasar dashboard; STC Pay must be activated on the merchant account.
6. Enter the **Live credentials**, Save, Test connection, then **Switch to live…** and type `LIVE`. Make one small real payment and refund it.

Replacing the keys of a gateway that is in use is tested first; a failing key is not saved. A gateway cannot be left enabled without its required keys.

## Before the admin manages them

Existing deployments that use `MOYASAR_*` / `TABBY_*` environment variables keep working unchanged ("Using server environment variables (legacy)"). The first save in the admin moves management to the dashboard; the environment values are then ignored and can be removed.

## Payment status and refunds

An order becomes paid only after the server fetches the status from the gateway (webhook body and browser redirect are never trusted). See `docs/ADMIN-SETTINGS-GUIDE.md` → Refunds. Uncertain refunds are reserved and reconciled with the gateway (`server/src/modules/payments/refund.service.ts`).

**Status: neither gateway has been tested with real credentials yet.** Treat steps 1–6 as the acceptance test.

## MyFatoorah

MyFatoorah takes card (mada, Visa, Mastercard), Apple Pay and STC Pay on its own hosted page.
**When MyFatoorah is enabled it is the card gateway** (it wins over Moyasar). Switch it off to
fall back to Moyasar. Tabby stays separate.

### What the client gives you

- An **API token**: MyFatoorah portal → Integration Settings → API Key → Add. Give it the
  permissions for payments, payment status and refunds.
- The **country** of the account (Saudi Arabia, Kuwait, UAE…). It picks the live API server:
  Saudi Arabia `api-sa.myfatoorah.com`, UAE `api-ae.…`, Qatar `api-qa.…`, Egypt `api-eg.…`,
  Kuwait / Bahrain / Oman / Jordan `api.myfatoorah.com`.
- For testing: a demo account (`demo.myfatoorah.com`) token. Test mode always calls
  `apitest.myfatoorah.com`. MyFatoorah's docs also publish a shared demo token (api-key page).

### Setup (Admin → Settings → Payments → MyFatoorah)

1. Test slot: paste the demo token and choose the country. Click **Test connection**. It lists
   the methods enabled on the account and creates nothing.
2. Webhook (recommended): portal → Integration Settings → Webhook Settings → enable,
   choose **version 2**, enable **secret key**, URL
   `https://<api-domain>/api/webhooks/myfatoorah`, events "Transaction status changed" and
   "Refund status changed". Paste the secret key into **Webhook secret key**.
3. Enable, then pay one order with a test card (e.g. mada `4464040000000007` 02/29 CVV 123,
   Visa/Master `5123450000000008` 01/39 CVV 100). Check that the order becomes paid.
4. Live slot: the live token + country (+ live webhook secret), Test connection, switch to live.

### How it works

- Checkout "card" → `SendPayment` (link) limited to the card methods. The customer picks mada /
  Visa / Mastercard on MyFatoorah. "Apple Pay" / "STC Pay" → `ExecutePayment` with that method.
  A method the account has not enabled gives a clear error.
- The return page and the webhook only trigger a check. The status always comes from
  `GetPaymentStatus` (by InvoiceId), and the amount is matched against the order.
- Refunds use `MakeRefund` (by InvoiceId). Uncertain refunds are reconciled with
  `GetRefundStatus`.
- Order number → `CustomerReference`, our payment id → `UserDefinedField`, so a payment can be
  found in the MyFatoorah portal.
- The amounts assume the account is in SAR (or shows SAR). If the account's base currency is
  different, MyFatoorah converts it. An amount that does not match goes to manual review and
  is never confirmed silently.
