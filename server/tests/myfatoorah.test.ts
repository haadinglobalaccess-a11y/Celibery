import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptFor, invalidateIntegrations, loadIntegrations } from '../src/integrations/credentials';
import { validateFieldValue } from '../src/integrations/credentials/definitions';
import { effectiveCardGateway, providerFor } from '../src/integrations/payments';
import { mapMyFatoorahStatus, matchMethods, myFatoorahBase, myFatoorahProvider, parseDisplayValue, signMyFatoorahWebhook, webhookSignatureString } from '../src/integrations/payments/myfatoorah';
import { IntegrationCredential, Order, Payment, ProcessedEvent, Product } from '../src/models';
import { address, client, contact, uid, useDatabase } from './helpers';

/** MyFatoorah adapter — mocked HTTP only (not a live gateway test). */
useDatabase();
const c = client();

const METHODS = [
  { PaymentMethodId: 1, PaymentMethodEn: 'KNET', PaymentMethodCode: 'kn', IsDirectPayment: false },
  { PaymentMethodId: 2, PaymentMethodEn: 'VISA/MASTER', PaymentMethodCode: 'vm', IsDirectPayment: false },
  { PaymentMethodId: 6, PaymentMethodEn: 'MADA', PaymentMethodCode: 'md', IsDirectPayment: false },
  { PaymentMethodId: 11, PaymentMethodEn: 'Apple Pay', PaymentMethodCode: 'ap', IsDirectPayment: false },
  { PaymentMethodId: 14, PaymentMethodEn: 'STC Pay', PaymentMethodCode: 'stc', IsDirectPayment: false },
  { PaymentMethodId: 20, PaymentMethodEn: 'Visa/Master Direct', PaymentMethodCode: 'vms', IsDirectPayment: true },
];

async function enableMyFatoorah(values: { apiKey?: string; country?: string; webhookSecret?: string } = {}) {
  const v = { apiKey: 'SK_SAU_test_token_1234567890abcdef', country: 'SAU', webhookSecret: 'mf-secret', ...values };
  await IntegrationCredential.deleteMany({ provider: 'myfatoorah' });
  await IntegrationCredential.create({
    provider: 'myfatoorah',
    enabled: true,
    activeMode: 'test',
    modes: {
      test: {
        values: { country: v.country },
        secrets: { apiKey: encryptFor('myfatoorah', 'test', 'apiKey', v.apiKey), webhookSecret: encryptFor('myfatoorah', 'test', 'webhookSecret', v.webhookSecret) },
      },
    },
  });
  invalidateIntegrations();
  await loadIntegrations(true);
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await IntegrationCredential.deleteMany({ provider: 'myfatoorah' });
  invalidateIntegrations();
});

const ok = (Data: unknown) => new Response(JSON.stringify({ IsSuccess: true, Message: '', ValidationErrors: null, Data }));

describe('MyFatoorah helpers', () => {
  it('chooses the API host from the mode and account country', () => {
    expect(myFatoorahBase('test', 'SAU')).toBe('https://apitest.myfatoorah.com');
    expect(myFatoorahBase('live', 'SAU')).toBe('https://api-sa.myfatoorah.com');
    expect(myFatoorahBase('live', 'KWT')).toBe('https://api.myfatoorah.com');
    expect(myFatoorahBase('live', 'ARE')).toBe('https://api-ae.myfatoorah.com');
    expect(myFatoorahBase('live', 'QAT')).toBe('https://api-qa.myfatoorah.com');
  });

  it('matches checkout methods to hosted MyFatoorah methods (never direct-payment ones)', () => {
    expect(matchMethods('card', METHODS).map((m) => m.PaymentMethodId)).toEqual([1, 2, 6]);
    expect(matchMethods('applepay', METHODS).map((m) => m.PaymentMethodId)).toEqual([11]);
    expect(matchMethods('stcpay', METHODS).map((m) => m.PaymentMethodId)).toEqual([14]);
  });

  it('maps GetPaymentStatus to our statuses and amounts in halalas', () => {
    expect(parseDisplayValue('1,234.50 SAR')).toEqual({ amount: 1234.5, currency: 'SAR' });
    expect(mapMyFatoorahStatus({ InvoiceId: 1, InvoiceStatus: 'Paid', InvoiceDisplayValue: '99.00 SAR', InvoiceTransactions: [{ TransactionStatus: 'Succss', PaymentId: 'p1' }] })).toEqual({
      status: 'paid',
      amount: 9900,
      currency: 'SAR',
      capturedPaymentId: 'p1',
    });
    expect(mapMyFatoorahStatus({ InvoiceId: 1, InvoiceStatus: 'Pending', InvoiceValue: 10 }).status).toBe('pending');
    expect(mapMyFatoorahStatus({ InvoiceId: 1, InvoiceStatus: 'Pending', InvoiceTransactions: [{ TransactionStatus: 'Failed', ErrorCode: 'MF002', Error: 'Declined' }] })).toMatchObject({ status: 'failed', reason: 'MF002 Declined' });
    expect(mapMyFatoorahStatus({ InvoiceId: 1, InvoiceStatus: 'Canceled' }).status).toBe('cancelled');
  });

  it('builds the webhook v2 signature exactly as documented', () => {
    const data = { Invoice: { Id: 6409988, Status: 'PAID', ExternalIdentifier: 'asdqwd-f13sdf-fasjkz' }, Transaction: { Status: 'SUCCESS', PaymentId: '07076409988323998875' } };
    expect(webhookSignatureString(1, data)).toBe('Invoice.Id=6409988,Invoice.Status=PAID,Transaction.Status=SUCCESS,Transaction.PaymentId=07076409988323998875,Invoice.ExternalIdentifier=asdqwd-f13sdf-fasjkz');
    const refund = { Refund: { Id: 111147, Status: 'REFUNDED' }, Amount: { ValueInBaseCurrency: 30 }, ReferencedInvoice: { Id: 5620277 } };
    expect(webhookSignatureString(2, refund)).toBe('Refund.Id=111147,Refund.Status=REFUNDED,Amount.ValueInBaseCurrency=30,ReferencedInvoice.Id=5620277');
    expect(webhookSignatureString(1, { Invoice: { Id: 1 } })).toBe('Invoice.Id=1,Invoice.Status=,Transaction.Status=,Transaction.PaymentId=,Invoice.ExternalIdentifier=');
    expect(webhookSignatureString(3, {})).toBeNull();
    const expected = createHmac('sha256', 'k').update(webhookSignatureString(1, data)!).digest('base64');
    expect(signMyFatoorahWebhook(1, data, 'k')).toBe(expected);
  });

  it('validates admin fields', () => {
    expect(validateFieldValue('myfatoorah', 'country', 'live', 'SAU')).toBeNull();
    expect(validateFieldValue('myfatoorah', 'country', 'live', 'USA')).toMatch(/country/);
    expect(validateFieldValue('myfatoorah', 'apiKey', 'test', 'short')).toMatch(/too short/);
  });
});

describe('MyFatoorah adapter (mocked HTTP)', () => {
  it('becomes the card gateway when enabled and creates a hosted card invoice', async () => {
    await enableMyFatoorah();
    expect(effectiveCardGateway()).toBe('myfatoorah');
    expect(providerFor('applepay')?.name).toBe('myfatoorah');
    const calls: { url: string; body: Record<string, unknown>; auth: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)), auth: (init.headers as Record<string, string>).Authorization });
        if (url.endsWith('/v2/InitiatePayment')) return ok({ PaymentMethods: METHODS });
        if (url.endsWith('/v2/SendPayment')) return ok({ InvoiceId: 555, InvoiceURL: 'https://demo.myfatoorah.com/ie/0106' });
        return new Response('{}', { status: 404 });
      }),
    );
    const res = await myFatoorahProvider.initiate({
      paymentId: 'pay_1',
      orderNumber: 'CLB-1',
      amount: 9950,
      currency: 'SAR',
      method: 'card',
      lang: 'ar',
      description: 'x',
      returnUrl: 'https://shop.test/ar/checkout/return?order=CLB-1',
      cancelUrl: 'https://shop.test/ar/checkout/return?order=CLB-1&cancelled=1',
      customer: { name: 'Test User', email: 't@test.local', phone: '+966500000000' },
      shippingAddress: { city: 'Riyadh', street: 'King Fahd', district: 'Olaya' },
      items: [],
    });
    expect(res).toEqual({ providerRef: '555', redirectUrl: 'https://demo.myfatoorah.com/ie/0106' });
    expect(calls[0].url).toBe('https://apitest.myfatoorah.com/v2/InitiatePayment');
    expect(calls[0].auth).toBe('Bearer SK_SAU_test_token_1234567890abcdef');
    expect(calls[1].body).toMatchObject({
      NotificationOption: 'LNK',
      InvoiceValue: 99.5,
      DisplayCurrencyIso: 'SAR',
      InvoicePaymentMethods: [1, 2, 6],
      CustomerReference: 'CLB-1',
      UserDefinedField: 'pay_1',
      CustomerMobile: '500000000',
      Language: 'AR',
    });
  });

  it('uses ExecutePayment with the Apple Pay method id and surfaces business rejections', async () => {
    await enableMyFatoorah();
    let executed: Record<string, unknown> | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith('/v2/InitiatePayment')) return ok({ PaymentMethods: METHODS });
        if (url.endsWith('/v2/ExecutePayment')) {
          executed = JSON.parse(String(init.body));
          return ok({ InvoiceId: 777, PaymentURL: 'https://demo.myfatoorah.com/pay/777' });
        }
        return new Response('{}', { status: 404 });
      }),
    );
    const input = { paymentId: 'p', orderNumber: 'CLB-2', amount: 1000, currency: 'SAR', method: 'applepay' as const, lang: 'en' as const, description: '', returnUrl: 'https://s/r', cancelUrl: 'https://s/c', customer: { name: 'A', email: '', phone: '' }, shippingAddress: { city: 'c', street: 's', district: 'd' }, items: [] };
    expect(await myFatoorahProvider.initiate(input)).toEqual({ providerRef: '777', redirectUrl: 'https://demo.myfatoorah.com/pay/777' });
    expect(executed).toMatchObject({ PaymentMethodId: 11, InvoiceValue: 10 });

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ IsSuccess: false, Message: 'Invalid data', ValidationErrors: [{ Name: 'InvoiceValue', Error: 'must be > 0' }], Data: null }))));
    await expect(myFatoorahProvider.initiate(input)).rejects.toMatchObject({ definitive: true, message: expect.stringContaining('InvoiceValue: must be > 0') });
  });

  it('refunds by invoice id and reports the refunded total', async () => {
    await enableMyFatoorah();
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        if (url.endsWith('/v2/MakeRefund')) return ok({ RefundId: 246275, RefundReference: '2026000012' });
        if (url.endsWith('/v2/GetRefundStatus')) return ok({ RefundStatusResult: [{ RefundStatus: 'Refunded', Amount: 10 }, { RefundStatus: 'Canceled', Amount: 5 }, { RefundStatus: 'Pending', Amount: 2.5 }] });
        return new Response('{}', { status: 404 });
      }),
    );
    expect(await myFatoorahProvider.refund!('555', 1000, 'damaged', { idempotencyKey: 'rf_1' })).toEqual({ providerRefundId: '246275' });
    expect(bodies[0]).toMatchObject({ Key: '555', KeyType: 'InvoiceId', Amount: 10, ExternalIdentifier: 'rf_1', ServiceChargeOnCustomer: false });
    expect(await myFatoorahProvider.fetchRefundedTotal!('555')).toBe(1250);
  });
});

describe('MyFatoorah webhook', () => {
  const sign = (data: unknown, secret = 'mf-secret') => signMyFatoorahWebhook(1, data, secret)!;

  it('rejects unsigned or wrongly signed events', async () => {
    await enableMyFatoorah();
    const body = { Event: { Code: 1, Name: 'PAYMENT_STATUS_CHANGED' }, Data: { Invoice: { Id: 1, Status: 'PAID' }, Transaction: { Status: 'SUCCESS', PaymentId: 'x' } } };
    expect((await c.post('/api/webhooks/myfatoorah').send(body)).status).toBe(403);
    expect((await c.post('/api/webhooks/myfatoorah').set('MyFatoorah-Signature', sign(body.Data, 'other')).send(body)).status).toBe(403);
  });

  it('confirms the order from GetPaymentStatus, once', async () => {
    // Order placed through the sandbox gateway, then treated as a MyFatoorah invoice.
    const product = await Product.findOne({ sku: 'DEMO-AD-30W' }).lean();
    const r = await c.post('/api/checkout').send({ idempotencyKey: uid(), items: [{ productId: String(product!._id), quantity: 1 }], contact, shippingAddress: address, paymentMethod: 'card' });
    expect(r.status).toBe(201);
    const order = await Order.findOne({ orderNumber: r.body.data.order.orderNumber }).lean();
    await Payment.updateMany({ order: order!._id }, { $set: { provider: 'myfatoorah', providerRef: '9001' } });

    await enableMyFatoorah();
    const amount = (order!.total / 100).toFixed(2);
    vi.stubGlobal('fetch', vi.fn(async () => ok({ InvoiceId: 9001, InvoiceStatus: 'Paid', InvoiceDisplayValue: `${amount} SAR`, InvoiceTransactions: [{ TransactionStatus: 'Succss', PaymentId: 'pid-1' }] })));
    const body = { Event: { Code: 1, Name: 'PAYMENT_STATUS_CHANGED' }, Data: { Invoice: { Id: 9001, Status: 'PAID', ExternalIdentifier: null }, Transaction: { Status: 'SUCCESS', PaymentId: 'pid-1' } } };
    const w1 = await c.post('/api/webhooks/myfatoorah').set('MyFatoorah-Signature', sign(body.Data)).send(body);
    expect(w1.status).toBe(200);
    expect(w1.body.data.result).toBe('paid');
    const w2 = await c.post('/api/webhooks/myfatoorah').set('MyFatoorah-Signature', sign(body.Data)).send(body);
    expect(w2.body.data.duplicate).toBe(true);
    expect(await ProcessedEvent.countDocuments({ provider: 'myfatoorah' })).toBe(1);
    const after = await Order.findById(order!._id).lean();
    expect(after!.paymentStatus).toBe('paid');
    expect(after!.status).toBe('confirmed');
  });
});
