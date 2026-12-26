import type { Id } from '../../lib/id';
import { env } from '../../config/env';
import { logger } from '../../lib/logger';
import { sha256 } from '../../lib/tokens';
import { integration, loadIntegrations } from '../../integrations/credentials';
import { whatsappNumber } from '../../integrations/notifications/whatsapp-channel';
import { Order, getSettings } from '../../models';
import type { OrderDoc } from '../../models/Order';

/**
 * Purchases reported to Meta, TikTok and Snapchat from the server (their "conversions APIs"), so a sale
 * is counted when the browser pixel is blocked or the customer never returns from the payment page.
 *
 * - Sent only when the customer accepted marketing cookies (stored with the order at checkout), the
 *   platform's pixel ID is set (Admin → Settings → SEO) and its access token is saved and switched on.
 * - Email and phone are hashed (SHA-256) before they leave the server, as the platforms require.
 * - The browser pixel sends the same event with the same ID (the order number): platforms count it once.
 * - Once per order. The browser details kept for matching are deleted from the order afterwards.
 */

type Marketing = Partial<Record<'ip' | 'userAgent' | 'fbp' | 'fbc' | 'ttp' | 'ttclid' | 'scid' | 'scclid', string | null>>;
type PixelIds = { metaPixelId?: string; tiktokPixelId?: string; snapPixelId?: string };
export type ConversionRequest = { platform: 'meta' | 'tiktok' | 'snap'; url: string; headers: Record<string, string>; body: Record<string, unknown> };
type Tokens = Record<'meta' | 'tiktok' | 'snap', { accessToken?: string; testEventCode?: string } | null>;

const defined = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && v !== null)) as Partial<T>;

/** The requests for one order (pure: unit tested). */
export function purchaseRequests(order: Pick<OrderDoc, 'orderNumber' | 'contact' | 'items' | 'total' | 'currency' | 'lang'> & { marketing?: Marketing | null }, ids: PixelIds, tokens: Tokens, now = Date.now()): ConversionRequest[] {
  const m = order.marketing ?? {};
  const time = Math.floor(now / 1000);
  const digits = whatsappNumber(order.contact.phone) ?? '';
  const em = sha256(order.contact.email.trim().toLowerCase());
  const page = `${env.PUBLIC_SITE_URL.replace(/\/$/, '')}/${order.lang === 'en' ? 'en' : 'ar'}/checkout`;
  const value = order.total / 100;
  const currency = order.currency || 'SAR';
  const items = order.items.map((i) => ({ id: i.sku, quantity: i.quantity, price: i.unitPrice / 100 }));
  const out: ConversionRequest[] = [];
  const json = { 'Content-Type': 'application/json' };

  if (ids.metaPixelId && tokens.meta?.accessToken) {
    out.push({
      platform: 'meta',
      url: `https://graph.facebook.com/v23.0/${encodeURIComponent(ids.metaPixelId)}/events`,
      headers: { ...json, Authorization: `Bearer ${tokens.meta.accessToken}` },
      body: defined({
        data: [
          {
            event_name: 'Purchase',
            event_time: time,
            event_id: order.orderNumber,
            action_source: 'website',
            event_source_url: page,
            user_data: defined({ em: [em], ph: digits ? [sha256(digits)] : undefined, country: [sha256('sa')], client_ip_address: m.ip, client_user_agent: m.userAgent, fbp: m.fbp, fbc: m.fbc }),
            custom_data: { currency, value, order_id: order.orderNumber, content_type: 'product', contents: items.map((i) => ({ id: i.id, quantity: i.quantity, item_price: i.price })) },
          },
        ],
        test_event_code: tokens.meta.testEventCode,
      }),
    });
  }
  if (ids.tiktokPixelId && tokens.tiktok?.accessToken) {
    out.push({
      platform: 'tiktok',
      url: 'https://business-api.tiktok.com/open_api/v1.3/event/track/',
      headers: { ...json, 'Access-Token': tokens.tiktok.accessToken },
      body: defined({
        event_source: 'web',
        event_source_id: ids.tiktokPixelId,
        test_event_code: tokens.tiktok.testEventCode,
        data: [
          {
            event: 'CompletePayment',
            event_time: time,
            event_id: order.orderNumber,
            user: defined({ email: em, phone: digits ? sha256(`+${digits}`) : undefined, ip: m.ip, user_agent: m.userAgent, ttclid: m.ttclid, ttp: m.ttp }),
            page: { url: page },
            properties: { currency, value, order_id: order.orderNumber, content_type: 'product', contents: items.map((i) => ({ content_id: i.id, quantity: i.quantity, price: i.price })) },
          },
        ],
      }),
    });
  }
  if (ids.snapPixelId && tokens.snap?.accessToken) {
    out.push({
      platform: 'snap',
      // Snapchat takes the token in the address only: this URL must never be logged.
      url: `https://tr.snapchat.com/v3/${encodeURIComponent(ids.snapPixelId)}/events?access_token=${encodeURIComponent(tokens.snap.accessToken)}`,
      headers: json,
      body: defined({
        data: [
          {
            event_name: 'PURCHASE',
            event_time: time,
            event_id: order.orderNumber,
            action_source: 'WEB',
            event_source_url: page,
            user_data: defined({ em: [em], ph: digits ? [sha256(digits)] : undefined, client_ip_address: m.ip, client_user_agent: m.userAgent, sc_click_id: m.scclid, sc_cookie1: m.scid }),
            custom_data: { currency, value: value.toFixed(2), order_id: order.orderNumber, contents: items.map((i) => ({ id: i.id, quantity: String(i.quantity), item_price: String(i.price) })) },
          },
        ],
        test_event_code: tokens.snap.testEventCode,
      }),
    });
  }
  return out;
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
let fetchImpl: FetchLike = (url, init) => fetch(url, init);

async function deliver(r: ConversionRequest, orderNumber: string) {
  for (let attempt = 1; ; attempt++) {
    let problem: string;
    let retry = true;
    try {
      const res = await fetchImpl(r.url, { method: 'POST', headers: r.headers, body: JSON.stringify(r.body), signal: AbortSignal.timeout(8_000) });
      const answer = (await res.json().catch(() => null)) as { code?: number; message?: string } | null;
      // TikTok answers 200 with a non-zero code when it refuses the event.
      if (res.ok && !(r.platform === 'tiktok' && answer?.code)) return;
      problem = `HTTP ${res.status}${r.platform === 'tiktok' && answer?.code ? ` code ${answer.code}` : ''}`;
      retry = res.status >= 500 || res.status === 429;
    } catch (e) {
      problem = (e as Error)?.name === 'TimeoutError' ? 'timeout' : 'network error';
    }
    if (!retry || attempt >= 2) {
      logger.warn('Conversion not reported', { platform: r.platform, order: orderNumber, problem });
      return;
    }
  }
}

/** Reports a confirmed order once. Never throws and never delays the order. */
export async function reportPurchase(orderId: Id): Promise<void> {
  try {
    const order = await Order.findOneAndUpdate({ _id: orderId, 'marketing.consent': true, 'marketing.sentAt': null }, { $set: { 'marketing.sentAt': new Date() } }, { new: true }).lean();
    if (!order) return;
    const [settings] = await Promise.all([getSettings(), loadIntegrations()]);
    const token = (key: 'meta_capi' | 'tiktok_events' | 'snap_capi') => {
      const i = integration(key);
      return i.enabled ? i.values : null;
    };
    const requests = purchaseRequests(order as unknown as OrderDoc, (settings?.tracking ?? {}) as PixelIds, { meta: token('meta_capi'), tiktok: token('tiktok_events'), snap: token('snap_capi') });
    await Promise.all(requests.map((r) => deliver(r, order.orderNumber)));
    await Order.updateOne({ _id: orderId }, { $set: { marketing: { consent: true, sentAt: new Date() } } });
  } catch (err) {
    logger.error('reportPurchase failed', { err: String(err) });
  }
}

/** Test hook. */
export function __setConversionsFetchForTests(fn: FetchLike | null) {
  fetchImpl = fn ?? ((url, init) => fetch(url, init));
}
