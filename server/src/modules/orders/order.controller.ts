import type { Request, Response } from 'express';
import { AppError, forbidden, notFound } from '../../lib/errors';
import { GatewayError } from '../../integrations/payments/http';
import { ok } from '../../lib/http';
import { safeEqual, sha256 } from '../../lib/tokens';
import { normalizeSaudiPhone } from '../../integrations/notifications';
import { Order, getSettings } from '../../models';
import { q } from '../../middleware/validate';
import { availablePaymentMethods, initiatePayment, retryPayment, verifyOrderPayment } from '../payments/payment.service';
import * as svc from './order.service';
import { markConverted } from '../checkout-drafts/draft.service';
import { trackSchema } from './order.schemas';
import { cancelReturnByCustomer, createReturn, returnOptions, toCustomerReturn } from '../returns/return.service';

export async function checkoutOptions(_req: Request, res: Response) {
  const s = await getSettings();
  return ok(res, {
    paymentMethods: availablePaymentMethods(s),
    freeDelivery: s?.commerce?.freeDelivery ?? true,
    deliveryFee: s?.commerce?.freeDelivery ? 0 : (s?.commerce?.deliveryFee ?? 0),
    freeDeliveryThreshold: s?.commerce?.freeDelivery ? null : (s?.commerce?.freeDeliveryThreshold ?? null),
    shippingAvailable: s?.commerce?.shippingAvailable !== false,
    shippingUnavailableMessage: s?.commerce?.shippingUnavailableMessage ?? { ar: '', en: '' },
    codMinOrderTotal: s?.commerce?.codMinOrderTotal ?? null,
    codCitiesLimited: (s?.commerce?.codAllowedCities ?? []).length > 0,
    courier: s?.commerce?.courierName ?? '',
    estimatedDelivery: s?.commerce?.estimatedDelivery ?? { ar: '', en: '' },
    codFee: s?.commerce?.codFee ?? 0,
    codMaxOrderTotal: s?.commerce?.codMaxOrderTotal ?? null,
  });
}

export async function quote(req: Request, res: Response) {
  const customerId = req.user?.type === 'customer' ? req.user.id : undefined;
  const result = await svc.quote(req.body.items, {
    discountCode: req.body.discountCode || undefined,
    paymentMethod: req.body.paymentMethod,
    customerId,
    email: req.body.email ?? req.user?.email,
    city: req.body.city,
  });
  return ok(res, result);
}

export async function checkout(req: Request, res: Response) {
  const customerId = req.user?.type === 'customer' ? req.user.id : undefined;
  const { order, accessToken, replayed } = await svc.createOrder(req.body, customerId, { ip: req.ip, userAgent: req.get('user-agent') });
  // The saved checkout becomes "converted" and points at this order (idempotent; never creates orders).
  await markConverted(req.body.draftToken, { customerId }, { _id: String(order._id), orderNumber: order.orderNumber });
  const view = svc.toCustomerOrder(order);
  if (order.paymentMethod === 'cod' || replayed) {
    return ok(res, { order: view, accessToken, replayed, redirectUrl: null }, replayed ? 200 : 201);
  }
  try {
    const pay = await initiatePayment(order, accessToken);
    return ok(res, { order: view, accessToken, replayed, redirectUrl: pay.redirectUrl, paymentId: pay.paymentId }, 201);
  } catch (err) {
    // The order exists and holds stock; the customer can retry payment from the order page.
    return ok(res, { order: view, accessToken, replayed, redirectUrl: null, paymentError: err instanceof AppError && !(err instanceof GatewayError) ? err.message : 'Could not start the payment. Please try again from your order page.' }, 201);
  }
}

/** The guest access token from the query string; arrays and other shapes are ignored. */
const queryToken = (req: Request) => (typeof req.query.token === 'string' && req.query.token ? req.query.token : undefined);

/** Grants access to an order for its owner, a holder of the guest access token, or staff. */
async function loadAccessibleOrder(req: Request, orderNumber: string, token?: string) {
  const order = await Order.findOne({ orderNumber }).select('+accessTokenHash').lean();
  if (!order) throw notFound('Order');
  const owner = req.user?.type === 'customer' && order.customer && String(order.customer) === req.user.id;
  const staff = req.user?.type === 'staff' && req.user.permissions.has('orders:read');
  const tokenOk = typeof token === 'string' && token.length > 0 && token.length <= 100 && Boolean(order.accessTokenHash) && safeEqual(sha256(token), String(order.accessTokenHash));
  if (!owner && !staff && !tokenOk) throw notFound('Order'); // do not reveal existence
  return order;
}

export async function verifyPayment(req: Request, res: Response) {
  const order = await loadAccessibleOrder(req, req.params.orderNumber, req.body?.token);
  await verifyOrderPayment(String(order._id));
  const fresh = await Order.findById(order._id).lean();
  return ok(res, svc.toCustomerOrder(fresh!));
}

export async function retry(req: Request, res: Response) {
  const order = await loadAccessibleOrder(req, req.params.orderNumber, req.body?.token);
  const result = await retryPayment(String(order._id), req.body?.token ?? null);
  return ok(res, result);
}

export async function getOrder(req: Request, res: Response) {
  const order = await loadAccessibleOrder(req, req.params.orderNumber, queryToken(req));
  return ok(res, svc.toCustomerOrder(order));
}

/** Public tracking by order number + token (full view) or + phone / email used for the order (limited view, no personal data). */
export async function track(req: Request, res: Response) {
  const input = q(req, trackSchema);
  const order = await Order.findOne({ orderNumber: input.orderNumber }).select('+accessTokenHash').lean();
  if (!order) throw notFound('Order');
  if (input.token && order.accessTokenHash && safeEqual(sha256(input.token), String(order.accessTokenHash))) return ok(res, { full: true, order: svc.toCustomerOrder(order) });
  const phoneMatches = Boolean(input.phone) && normalizeSaudiPhone(input.phone!) === normalizeSaudiPhone(order.contact.phone);
  const emailMatches = Boolean(input.email) && Boolean(order.contact.email) && safeEqual(input.email!, String(order.contact.email).trim().toLowerCase());
  if (phoneMatches || emailMatches) {
    const v = svc.toCustomerOrder(order);
    return ok(res, {
      full: false,
      order: {
        orderNumber: v.orderNumber,
        createdAt: v.createdAt,
        status: v.status,
        paymentStatus: v.paymentStatus,
        total: v.total,
        items: v.items.map((i) => ({ name: i.name, quantity: i.quantity, image: i.image })),
        delivery: { courier: v.delivery?.courier, trackingNumber: v.delivery?.trackingNumber, trackingUrl: v.delivery?.trackingUrl, shippedAt: v.delivery?.shippedAt, deliveredAt: v.delivery?.deliveredAt, estimatedDelivery: v.delivery?.estimatedDelivery },
        history: v.history,
      },
    });
  }
  throw notFound('Order');
}

export async function myOrders(req: Request, res: Response) {
  if (req.user?.type !== 'customer') throw forbidden();
  const orders = await Order.find({ customer: req.user.id }).sort({ createdAt: -1 }).limit(100).lean();
  return ok(res, orders.map(svc.toCustomerOrder));
}

/** Return options and existing return requests for an order the caller can access. */
export async function orderReturns(req: Request, res: Response) {
  const order = await loadAccessibleOrder(req, req.params.orderNumber, queryToken(req));
  return ok(res, await returnOptions(order));
}

export async function requestReturn(req: Request, res: Response) {
  const order = await loadAccessibleOrder(req, req.params.orderNumber, req.body?.token);
  const customerId = req.user?.type === 'customer' ? req.user.id : undefined;
  const r = await createReturn(order, { items: req.body.items, reason: req.body.reason, details: req.body.details }, { byCustomer: req.user?.type !== 'staff', userId: req.user?.id, customerId });
  return ok(res, toCustomerReturn(r), 201);
}

export async function cancelReturn(req: Request, res: Response) {
  const order = await loadAccessibleOrder(req, req.params.orderNumber, req.body?.token);
  return ok(res, toCustomerReturn(await cancelReturnByCustomer(req.params.returnNumber, order._id)));
}
