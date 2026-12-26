import type { PublicSettings } from './types';

/**
 * Measurement: Google Analytics 4, Meta, TikTok and Snapchat.
 *
 * Nothing loads until an ID is saved in Admin → Settings → SEO AND the visitor agreed (or the owner
 * switched the question off there). Every shop event goes to each configured platform under its own
 * name. Prices are SAR, product IDs are SKUs — the same IDs as the Google Merchant feed. Purchases carry
 * the order number, so the copy the server sends (server/src/modules/tracking) is counted once.
 *
 * Addresses that hold an access token (order tracking, password reset) are never sent anywhere.
 */
export type TrackingConfig = NonNullable<PublicSettings['tracking']>;
export type TrackedItem = { id: string; name: string; price: number; quantity: number };
type ShopEvent = 'view_item' | 'add_to_cart' | 'begin_checkout' | 'purchase';

const CONSENT_KEY = 'celibery.consent.v1';
const CLICK_KEY = 'celibery.adclick.v1';
const PURCHASED_KEY = 'celibery.purchases.v1';
/** Dispatched to show the question again (footer "Cookie settings"). */
export const CONSENT_EVENT = 'celibery:consent';

const read = (store: () => Storage, key: string) => {
  try {
    return store().getItem(key);
  } catch {
    return null;
  }
};
const write = (store: () => Storage, key: string, value: string) => {
  try {
    store().setItem(key, value);
  } catch {
    /* storage blocked: the answer lasts for this page view */
  }
};
const local = () => localStorage;
const session = () => sessionStorage;

let config: TrackingConfig | null = null;
let answer: 'yes' | 'no' | null = (() => {
  const v = typeof window === 'undefined' ? null : read(local, CONSENT_KEY);
  return v === 'yes' || v === 'no' ? v : null;
})();

export const isConfigured = (c: TrackingConfig | null | undefined) => Boolean(c && (c.ga4Id || c.metaPixelId || c.tiktokPixelId || c.snapPixelId));
export const consentAnswer = () => answer;
const allowed = () => isConfigured(config) && (answer === 'yes' || (answer === null && config?.askConsent === false));
/** True while tags are (or will be) active on this device. */
export const trackingActive = () => allowed();

export function setConsent(yes: boolean) {
  const withdrawn = !yes && loaded;
  answer = yes ? 'yes' : 'no';
  write(local, CONSENT_KEY, answer);
  // Tags already on the page cannot be unloaded: a fresh page has none.
  if (withdrawn) window.location.reload();
  else if (yes) pageView();
}

// ---- tags ------------------------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any -- the platforms' own globals */
const w = (typeof window === 'undefined' ? {} : window) as any;
let loaded = false;

function script(src: string) {
  const s = document.createElement('script');
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
}

/** The platforms' standard loaders, written out here because the security policy forbids inline scripts. */
function load(c: TrackingConfig) {
  if (loaded) return;
  loaded = true;
  if (c.ga4Id) {
    w.dataLayer = w.dataLayer ?? [];
    w.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params -- Google's tag needs the arguments object itself
      w.dataLayer.push(arguments);
    };
    w.gtag('js', new Date());
    w.gtag('config', c.ga4Id, { send_page_view: false, currency: 'SAR' });
    script(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(c.ga4Id)}`);
  }
  if (c.metaPixelId) {
    const fbq: any = (...args: unknown[]) => (fbq.callMethod ? fbq.callMethod(...args) : fbq.queue.push(args));
    Object.assign(fbq, { push: fbq, loaded: true, version: '2.0', queue: [], disablePushState: true });
    w.fbq = w._fbq = fbq;
    fbq('init', c.metaPixelId);
    script('https://connect.facebook.net/en_US/fbevents.js');
  }
  if (c.tiktokPixelId) {
    const src = 'https://analytics.tiktok.com/i18n/pixel/events.js';
    const ttq: any = [];
    w.TiktokAnalyticsObject = 'ttq';
    w.ttq = ttq;
    ttq.methods = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie', 'holdConsent', 'revokeConsent', 'grantConsent'];
    ttq.setAndDefer = (t: any, m: string) => {
      t[m] = (...args: unknown[]) => t.push([m, ...args]);
    };
    for (const m of ttq.methods) ttq.setAndDefer(ttq, m);
    ttq.instance = (id: string) => {
      const inst = ttq._i[id] ?? [];
      for (const m of ttq.methods) ttq.setAndDefer(inst, m);
      return inst;
    };
    ttq._i = { [c.tiktokPixelId]: Object.assign([], { _u: src }) };
    ttq._t = { [c.tiktokPixelId]: Date.now() };
    ttq._o = { [c.tiktokPixelId]: {} };
    script(`${src}?sdkid=${encodeURIComponent(c.tiktokPixelId)}&lib=ttq`);
  }
  if (c.snapPixelId) {
    const snaptr: any = (...args: unknown[]) => (snaptr.handleRequest ? snaptr.handleRequest(...args) : snaptr.queue.push(args));
    snaptr.queue = [];
    w.snaptr = snaptr;
    snaptr('init', c.snapPixelId);
    script('https://sc-static.net/scevent.min.js');
  }
}

const holdsToken = () => /[?&](token|key|code)=/.test(window.location.search);

/** Loads the tags when they are allowed; false = send nothing. */
function ready(): boolean {
  if (!config || !allowed() || holdsToken()) return false;
  load(config);
  return true;
}

// ---- events ----------------------------------------------------------------------------------------

export function configureTracking(c: TrackingConfig | undefined) {
  config = c ?? null;
}

/** Remembers which ad brought the visitor (only once they agreed), for matching a later order. */
function rememberClick() {
  const q = new URLSearchParams(window.location.search);
  const ttclid = q.get('ttclid');
  const scclid = q.get('ScCid');
  if (ttclid || scclid) write(session, CLICK_KEY, JSON.stringify({ ttclid: ttclid ?? undefined, scclid: scclid ?? undefined }));
}

export function pageView() {
  if (!ready()) return;
  rememberClick();
  w.gtag?.('event', 'page_view', { page_location: window.location.href, page_title: document.title });
  w.fbq?.('track', 'PageView');
  w.ttq?.page?.();
  w.snaptr?.('track', 'PAGE_VIEW');
}

const NAMES: Record<ShopEvent, { meta: string; tiktok: string; snap: string }> = {
  view_item: { meta: 'ViewContent', tiktok: 'ViewContent', snap: 'VIEW_CONTENT' },
  add_to_cart: { meta: 'AddToCart', tiktok: 'AddToCart', snap: 'ADD_CART' },
  begin_checkout: { meta: 'InitiateCheckout', tiktok: 'InitiateCheckout', snap: 'START_CHECKOUT' },
  purchase: { meta: 'Purchase', tiktok: 'CompletePayment', snap: 'PURCHASE' },
};

/** `price` and `total` in halalas, as everywhere in the storefront. */
export function trackShop(event: ShopEvent, items: TrackedItem[], opts: { total?: number; orderNumber?: string } = {}) {
  if (!items.length || !ready()) return;
  const value = (opts.total ?? items.reduce((s, i) => s + i.price * i.quantity, 0)) / 100;
  const currency = 'SAR';
  const id = opts.orderNumber;
  const n = NAMES[event];
  w.gtag?.('event', event, { currency, value, ...(id ? { transaction_id: id } : {}), items: items.map((i) => ({ item_id: i.id, item_name: i.name, price: i.price / 100, quantity: i.quantity })) });
  w.fbq?.('track', n.meta, { currency, value, content_type: 'product', content_ids: items.map((i) => i.id), contents: items.map((i) => ({ id: i.id, quantity: i.quantity })) }, ...(id ? [{ eventID: id }] : []));
  w.ttq?.track?.(n.tiktok, { currency, value, content_type: 'product', contents: items.map((i) => ({ content_id: i.id, content_name: i.name, quantity: i.quantity, price: i.price / 100 })) }, ...(id ? [{ event_id: id }] : []));
  w.snaptr?.('track', n.snap, { currency, price: value, item_ids: items.map((i) => i.id), number_items: items.reduce((s, i) => s + i.quantity, 0), ...(id ? { transaction_id: id, client_dedup_id: id } : {}) });
}

/** One purchase per order on this device, however often its page is opened again. */
export function trackPurchase(orderNumber: string, items: TrackedItem[], total: number) {
  if (!allowed()) return;
  let done: string[] = [];
  try {
    done = JSON.parse(read(local, PURCHASED_KEY) ?? '[]') as string[];
  } catch {
    /* start again */
  }
  if (!Array.isArray(done) || done.includes(orderNumber)) return;
  // The order link's access token leaves the address bar first: tags report the page address.
  if (holdsToken()) {
    const u = new URL(window.location.href);
    u.searchParams.delete('token');
    window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash);
  }
  if (holdsToken()) return;
  write(local, PURCHASED_KEY, JSON.stringify([orderNumber, ...done].slice(0, 20)));
  trackShop('purchase', items, { total, orderNumber });
}

const cookie = (name: string) => {
  const m = new RegExp(`(?:^|; )${name}=([^;]*)`).exec(document.cookie);
  return m ? decodeURIComponent(m[1]) : undefined;
};

/** Sent with an order so the server can report the sale too; undefined without consent. */
export function checkoutTracking() {
  if (!allowed()) return undefined;
  let click: { ttclid?: string; scclid?: string } = {};
  try {
    click = JSON.parse(read(session, CLICK_KEY) ?? '{}') as typeof click;
  } catch {
    /* none */
  }
  return { consent: true as const, fbp: cookie('_fbp'), fbc: cookie('_fbc'), ttp: cookie('_ttp'), scid: cookie('_scid'), ttclid: click.ttclid, scclid: click.scclid };
}
