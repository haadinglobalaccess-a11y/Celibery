import { createHmac } from 'node:crypto';
import { integration } from '../credentials';
import { GatewayError, gatewayFetch } from './http';
import type { CredentialCheck, InitiateInput, PaymentProvider, StatusResult } from './types';

/**
 * MyFatoorah adapter (API v2) — hosted payment page for mada, Visa, Mastercard, AMEX, Apple Pay,
 * STC Pay, KNET, Benefit… (whatever methods are enabled on the merchant account).
 *
 * Flow:
 *  1. InitiatePayment  → lists the methods enabled on the account for this amount/currency.
 *  2. card            → SendPayment (NotificationOption "LNK") limited to the card methods: the
 *                        customer picks mada / Visa / Mastercard on MyFatoorah's invoice page.
 *     applepay/stcpay → ExecutePayment with that method's PaymentMethodId.
 *     Either way we redirect to the hosted page; MyFatoorah sends the customer back to
 *     CallBackUrl (success) or ErrorUrl (failure) with ?paymentId=… appended.
 *  3. GetPaymentStatus (KeyType "InvoiceId") is the source of truth — the redirect and the
 *     webhook only tell us *when* to ask (payment.service.ts → verifyPayment).
 *  4. MakeRefund / GetRefundStatus for refunds.
 *
 * Credentials (Admin → Settings → Payments, encrypted at rest):
 *  - apiKey        : the API token from MyFatoorah portal → Integration Settings → API Key.
 *  - country       : the country of the MyFatoorah account (picks the live API host).
 *  - webhookSecret : the "secret key" shown on the portal's Webhook Settings page (webhook v2).
 * Test mode always uses https://apitest.myfatoorah.com (demo account / demo token).
 *
 * Amounts: our ledger is in minor units (halalas); MyFatoorah takes decimal amounts.
 *
 * STATUS: implemented against docs.myfatoorah.com (API v2, webhook v2); NOT verified against a
 * live account yet — run one test payment with the demo token before switching to live.
 */

export const MYFATOORAH_TEST_BASE = 'https://apitest.myfatoorah.com';

/** Live API host per account country (docs.myfatoorah.com → Overview → Base URLs). */
export const MYFATOORAH_LIVE_BASES: Record<string, string> = {
  KWT: 'https://api.myfatoorah.com',
  BHR: 'https://api.myfatoorah.com',
  JOR: 'https://api.myfatoorah.com',
  OMN: 'https://api.myfatoorah.com',
  ARE: 'https://api-ae.myfatoorah.com',
  SAU: 'https://api-sa.myfatoorah.com',
  QAT: 'https://api-qa.myfatoorah.com',
  EGY: 'https://api-eg.myfatoorah.com',
};

type Vals = Record<string, string>;
const current = () => integration('myfatoorah');

/** Base URL for a mode and country. Unknown country in live mode falls back to Saudi Arabia (store's market). */
export function myFatoorahBase(mode: 'test' | 'live', country?: string): string {
  if (mode === 'test') return MYFATOORAH_TEST_BASE;
  return MYFATOORAH_LIVE_BASES[(country ?? '').toUpperCase()] ?? MYFATOORAH_LIVE_BASES.SAU;
}

type Envelope<T> = { IsSuccess?: boolean; Message?: string; ValidationErrors?: { Name?: string; Error?: string }[] | null; Data?: T };

async function call<T>(path: string, body: unknown, opts: { values?: Vals; mode?: 'test' | 'live'; timeoutMs?: number } = {}): Promise<T> {
  const cur = current();
  const values = opts.values ?? cur.values;
  const base = myFatoorahBase(opts.mode ?? cur.mode, values.country);
  const res = await gatewayFetch<Envelope<T>>('myfatoorah', `${base}/v2/${path}`, {
    method: 'POST',
    timeoutMs: opts.timeoutMs,
    headers: { Authorization: `Bearer ${values.apiKey ?? ''}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.IsSuccess === false || res.Data === undefined || res.Data === null) {
    const details = (res.ValidationErrors ?? [])
      .map((v) => [v.Name, v.Error].filter(Boolean).join(': '))
      .filter(Boolean)
      .join('; ');
    // A 2xx answer with IsSuccess=false is a business rejection: nothing was created.
    throw new GatewayError('myfatoorah', 422, true, `MyFatoorah: ${res.Message || 'request rejected'}${details ? ` (${details})` : ''}`.slice(0, 300));
  }
  return res.Data;
}

/** Decimal amount for the API (two decimals — SAR/AED/QAR/EGP; the store charges SAR). */
const major = (minor: number) => Math.round(minor) / 100;
const minor = (amount: number | string) => Math.round(Number(amount) * 100);

export type MfPaymentMethod = {
  PaymentMethodId: number;
  PaymentMethodEn?: string;
  PaymentMethodCode?: string;
  IsDirectPayment?: boolean;
  TotalAmount?: number;
  CurrencyIso?: string;
};

const CODE = (m: MfPaymentMethod) => (m.PaymentMethodCode ?? '').toLowerCase();
const NAME = (m: MfPaymentMethod) => (m.PaymentMethodEn ?? '').toLowerCase();

/** Picks the MyFatoorah methods that match one of our checkout methods. Direct-payment methods are skipped (they need raw card data). */
export function matchMethods(method: InitiateInput['method'], list: MfPaymentMethod[]): MfPaymentMethod[] {
  const hosted = list.filter((m) => !m.IsDirectPayment);
  switch (method) {
    case 'applepay':
      return hosted.filter((m) => CODE(m) === 'ap' || NAME(m).includes('apple'));
    case 'stcpay':
      return hosted.filter((m) => CODE(m) === 'stc' || NAME(m).includes('stc'));
    case 'card':
      return hosted.filter(
        (m) => ['md', 'vm', 'ae', 'kn', 'b', 'np', 'uaecc', 'vms'].includes(CODE(m)) || /mada|visa|master|amex|american express|knet|benefit|debit|credit/.test(NAME(m)),
      );
    default:
      return [];
  }
}

type MfTransaction = { TransactionStatus?: string; PaymentId?: string; Error?: string; ErrorCode?: string; TransactionDate?: string };
type MfStatus = {
  InvoiceId: number;
  InvoiceStatus: string;
  InvoiceValue?: number;
  InvoiceDisplayValue?: string;
  CustomerReference?: string;
  UserDefinedField?: string;
  ExpiryDate?: string;
  InvoiceTransactions?: MfTransaction[];
};

const SUCCESS_TX = ['succss', 'success', 'captured'];

/** Parses "1,234.50 SAR" (InvoiceDisplayValue) into amount + currency. */
export function parseDisplayValue(s?: string): { amount: number; currency: string } | null {
  const m = /^\s*([\d.,]+)\s+([A-Za-z]{3})\s*$/.exec(s ?? '');
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? { amount: n, currency: m[2].toUpperCase() } : null;
}

/** Maps GetPaymentStatus data to our status. Exported for unit tests. */
export function mapMyFatoorahStatus(d: MfStatus): StatusResult {
  const shown = parseDisplayValue(d.InvoiceDisplayValue);
  const money = shown ? { amount: minor(shown.amount), currency: shown.currency } : d.InvoiceValue !== undefined ? { amount: minor(d.InvoiceValue) } : {};
  const txs = d.InvoiceTransactions ?? [];
  const paidTx = txs.find((t) => SUCCESS_TX.includes((t.TransactionStatus ?? '').toLowerCase()));
  const status = (d.InvoiceStatus ?? '').toLowerCase();
  if (status === 'paid' || paidTx) return { status: 'paid', ...money, capturedPaymentId: paidTx?.PaymentId };
  if (status === 'canceled' || status === 'cancelled') return { status: 'cancelled', ...money };
  if (status === 'expired') return { status: 'expired', ...money };
  // Still "Pending": report the latest attempt so the customer sees it failed and may try again
  // (a later success on the same invoice is still applied — payment.service PAYABLE statuses).
  const last = txs[txs.length - 1];
  const lastStatus = (last?.TransactionStatus ?? '').toLowerCase();
  if (lastStatus === 'authorize') return { status: 'authorized', ...money };
  if (lastStatus === 'failed') return { status: 'failed', ...money, reason: [last?.ErrorCode, last?.Error].filter(Boolean).join(' ').slice(0, 200) };
  if (lastStatus === 'canceled') return { status: 'cancelled', ...money };
  return { status: 'pending', ...money };
}

async function initiate(input: InitiateInput) {
  const amount = major(input.amount);
  const methods = await call<{ PaymentMethods: MfPaymentMethod[] }>('InitiatePayment', { InvoiceAmount: amount, CurrencyIso: input.currency });
  const matches = matchMethods(input.method, methods.PaymentMethods ?? []);
  if (!matches.length) throw new GatewayError('myfatoorah', 422, true, `This payment method (${input.method}) is not enabled on the MyFatoorah account`);

  const phone = input.customer.phone.replace(/[^\d]/g, '');
  const local = phone.startsWith('966') ? phone.slice(3) : phone.replace(/^0+/, '');
  const common = {
    CustomerName: input.customer.name.slice(0, 100) || 'Customer',
    CustomerEmail: input.customer.email || undefined,
    MobileCountryCode: '+966',
    CustomerMobile: local.slice(0, 11) || undefined,
    InvoiceValue: amount,
    DisplayCurrencyIso: input.currency,
    CallBackUrl: input.returnUrl,
    ErrorUrl: input.cancelUrl,
    Language: input.lang === 'ar' ? 'AR' : 'EN',
    CustomerReference: input.orderNumber,
    UserDefinedField: input.paymentId,
    CustomerAddress: { Block: '', Street: input.shippingAddress.street.slice(0, 100), HouseBuildingNo: '', Address: `${input.shippingAddress.district}, ${input.shippingAddress.city}`.slice(0, 200), AddressInstructions: '' },
    // Items are not sent: MyFatoorah requires InvoiceValue to equal the sum of the items exactly,
    // and our total also contains shipping, discounts and VAT rounding.
  };

  if (input.method === 'card') {
    // Hosted invoice: the customer chooses mada / Visa / Mastercard there.
    const r = await call<{ InvoiceId: number; InvoiceURL: string }>('SendPayment', {
      ...common,
      NotificationOption: 'LNK',
      InvoicePaymentMethods: matches.map((m) => m.PaymentMethodId),
    });
    if (!r.InvoiceId || !r.InvoiceURL) throw new GatewayError('myfatoorah', 502, false, 'MyFatoorah did not return a payment link');
    return { providerRef: String(r.InvoiceId), redirectUrl: r.InvoiceURL };
  }

  const r = await call<{ InvoiceId: number; PaymentURL: string }>('ExecutePayment', { ...common, PaymentMethodId: matches[0].PaymentMethodId });
  if (!r.InvoiceId || !r.PaymentURL) throw new GatewayError('myfatoorah', 502, false, 'MyFatoorah did not return a payment page');
  return { providerRef: String(r.InvoiceId), redirectUrl: r.PaymentURL };
}

type MfRefund = { RefundId?: number; RefundStatus?: string; Amount?: number; RefundAmount?: number };

export const myFatoorahProvider: PaymentProvider = {
  name: 'myfatoorah',
  isConfigured: () => {
    const i = current();
    return i.enabled && Boolean(i.values.apiKey);
  },
  initiate,
  async fetchStatus(ref: string) {
    const d = await call<MfStatus>('GetPaymentStatus', { Key: ref, KeyType: 'InvoiceId' });
    return mapMyFatoorahStatus(d);
  },
  async refund(ref: string, amount: number, reason: string, opts) {
    // MyFatoorah asks merchants to send one refund at a time; refund.service.ts serialises refunds
    // per payment and reconciles uncertain outcomes with fetchRefundedTotal().
    const r = await call<{ RefundId?: number; RefundReference?: string }>('MakeRefund', {
      Key: ref,
      KeyType: 'InvoiceId',
      Amount: major(amount),
      Comment: (reason || 'Refund').slice(0, 200),
      ServiceChargeOnCustomer: false,
      ExternalIdentifier: opts?.idempotencyKey,
    });
    return { providerRefundId: String(r.RefundId ?? r.RefundReference ?? opts?.idempotencyKey ?? '') };
  },
  async fetchRefundedTotal(ref: string) {
    const d = await call<{ RefundStatusResult?: MfRefund[] }>('GetRefundStatus', { Key: ref, KeyType: 'InvoiceId' });
    return (d.RefundStatusResult ?? [])
      .filter((r) => !['canceled', 'cancelled', 'rejected', 'failed'].includes((r.RefundStatus ?? '').toLowerCase()))
      .reduce((sum, r) => sum + minor(r.RefundAmount ?? r.Amount ?? 0), 0);
  },
  async verifyCredentials(values, modeArg): Promise<CredentialCheck> {
    const key = values.apiKey ?? '';
    if (!key) return { ok: false, status: 'failed', message: 'API token is missing' };
    const mode = modeArg ?? current().mode;
    try {
      // Read-only call: lists the payment methods for 1 SAR. Creates nothing, moves no money.
      const d = await call<{ PaymentMethods: MfPaymentMethod[] }>('InitiatePayment', { InvoiceAmount: 1, CurrencyIso: 'SAR' }, { values, mode, timeoutMs: 15_000 });
      const names = (d.PaymentMethods ?? []).map((m) => m.PaymentMethodEn).filter(Boolean).slice(0, 8).join(', ');
      return { ok: true, status: 'ok', message: `MyFatoorah (${mode}) accepted the token${names ? ` — methods: ${names}` : ''}` };
    } catch (e) {
      const g = e as GatewayError;
      if (g.httpStatus === 401 || g.httpStatus === 403) return { ok: false, status: 'failed', message: `MyFatoorah rejected the token for ${mode} mode (unauthorised) — check the token and the account country` };
      if (g.httpStatus === 422) return { ok: false, status: 'failed', message: g.message };
      return { ok: false, status: 'failed', message: `Could not reach MyFatoorah to verify (${g.httpStatus ?? 'network'}) — try again` };
    }
  },
};

// ---- Webhook v2 signature ------------------------------------------------------------

const get = (obj: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);

/** Signed fields per webhook v2 event code (docs.myfatoorah.com → Webhook signature), in order. */
const SIGNED_FIELDS: Record<number, string[]> = {
  1: ['Invoice.Id', 'Invoice.Status', 'Transaction.Status', 'Transaction.PaymentId', 'Invoice.ExternalIdentifier'],
  2: ['Refund.Id', 'Refund.Status', 'Amount.ValueInBaseCurrency', 'ReferencedInvoice.Id'],
};

/** "Key=value,Key2=value2" over the event's signed Data fields (null → empty). */
export function webhookSignatureString(code: number, data: unknown): string | null {
  const fields = SIGNED_FIELDS[code];
  if (!fields) return null;
  return fields
    .map((f) => {
      const v = get(data, f);
      return `${f}=${v === null || v === undefined ? '' : String(v)}`;
    })
    .join(',');
}

/** Base64 HMAC-SHA256 signature MyFatoorah sends in the MyFatoorah-Signature header. */
export function signMyFatoorahWebhook(code: number, data: unknown, secret: string): string | null {
  const s = webhookSignatureString(code, data);
  if (s === null) return null;
  return createHmac('sha256', Buffer.from(secret, 'utf8')).update(Buffer.from(s, 'utf8')).digest('base64');
}
