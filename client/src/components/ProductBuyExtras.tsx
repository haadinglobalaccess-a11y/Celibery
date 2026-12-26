import { useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n/I18n';
import { arrivalDate } from '../lib/productFaq';
import type { Lang } from '../lib/types';
import { useMoney } from '../state/currency';
import { useSettings, whatsappLink } from '../state/settings';
import '../styles/productBuy.css';
import { Icon, WhatsAppGlyph } from './Icon';

/**
 * Product-page purchase helpers under "Add to cart": what the order costs to receive and how it can
 * be paid, a direct "Buy now", and ordering through the store's WhatsApp.
 *
 * Every line follows Admin → Settings and is shown only when it is true for this store: free delivery
 * (commerce.freeDelivery / freeDeliveryThreshold), cash on delivery (payments.cod), and the online
 * methods (card, Apple Pay, STC Pay, tabby) only once the payment gateway is live, not in sandbox, so
 * a customer is never promised a method checkout cannot take. Nothing here is a countdown, a stock
 * count or a review: those come from real data elsewhere on the page or not at all.
 */
const copy = {
  en: {
    freeDelivery: 'Free delivery',
    freeOver: (v: string) => `Free delivery on orders over ${v}`,
    cod: 'Cash on delivery available',
    tabby: (v: string) => `Or 4 interest-free payments of ${v} with tabby`,
    buyNow: 'Buy now',
    whatsapp: 'Order on WhatsApp',
    message: (name: string, sku: string, qty: number, url: string) => `Hello CELIBERY, I would like to order:\n${name} (SKU ${sku}) × ${qty}\n${url}`,
    eta: (d: string) => `Order now, arrives by ${d}`,
    pay: 'Ways to pay',
    card: 'Card / mada',
    cash: 'Cash on delivery',
  },
  ar: {
    freeDelivery: 'توصيل مجاني',
    freeOver: (v: string) => `توصيل مجاني للطلبات فوق ${v}`,
    cod: 'الدفع عند الاستلام متاح',
    tabby: (v: string) => `أو قسّمها على 4 دفعات بدون فوائد بقيمة ${v} مع tabby`,
    buyNow: 'اشترِ الآن',
    whatsapp: 'اطلب عبر واتساب',
    message: (name: string, sku: string, qty: number, url: string) => `مرحبًا سيليبري، أرغب في طلب:\n${name} (SKU ${sku}) × ${qty}\n${url}`,
    eta: (d: string) => `اطلب الآن ويصلك بحلول ${d}`,
    pay: 'طرق الدفع',
    card: 'بطاقة / مدى',
    cash: 'الدفع عند الاستلام',
  },
} satisfies Record<Lang, unknown>;

/** Delivery and payment lines shown right under the price. */
export function ProductPerks({ price }: { price: number }) {
  const { lang } = useI18n();
  const money = useMoney();
  const s = useSettings();
  const c = copy[lang];
  const pay = s?.payments;
  const live = pay && !pay.sandbox;
  const commerce = s?.commerce;
  const lines: { icon: string; text: string; key: string }[] = [];
  if (commerce?.shippingAvailable !== false && commerce?.freeDelivery) {
    const over = commerce.freeDeliveryThreshold;
    lines.push({ key: 'delivery', icon: 'truck', text: over && over > price ? c.freeOver(money(over)) : c.freeDelivery });
  }
  // The latest day from Admin → Settings → Shipping ("Delivery takes at most"); nothing when not set.
  const days = Number(commerce?.deliveryDaysMax ?? 0);
  if (commerce?.shippingAvailable !== false && days > 0) {
    const day = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(arrivalDate(days));
    lines.unshift({ key: 'eta', icon: 'clock', text: c.eta(day) });
  }
  if (pay?.cod) lines.push({ key: 'cod', icon: 'cash', text: c.cod });
  if (live && pay.tabby && price > 0) lines.push({ key: 'tabby', icon: 'clock', text: c.tabby(money(Math.ceil(price / 4))) });
  if (!lines.length) return null;
  return (
    <ul className="cx-perks" data-testid="product-perks">
      {lines.map((l) => (
        <li key={l.key} className={l.key === 'eta' ? 'cx-perks__eta' : undefined}>
          <Icon name={l.icon} />
          <span>{l.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** "Buy now" and "Order on WhatsApp" under the add-to-cart row, then the accepted payment methods. */
export function ProductBuyMore({ available, onAdd, name, sku, qty }: { available: boolean; onAdd: () => void; name: string; sku: string; qty: number }) {
  const { lang, p } = useI18n();
  const navigate = useNavigate();
  const s = useSettings();
  const c = copy[lang];
  const url = window.location.href.split('?')[0];
  const wa = whatsappLink(s?.business?.whatsappNumber, c.message(name, sku, qty, url));
  const pay = s?.payments;
  const live = pay && !pay.sandbox;
  const methods = [
    live && pay.applepay ? 'Apple Pay' : '',
    live && pay.card ? c.card : '',
    live && pay.stcpay ? 'STC Pay' : '',
    live && pay.tabby ? 'tabby' : '',
    pay?.cod ? c.cash : '',
  ].filter(Boolean);
  return (
    <>
      {available || wa ? (
        <div className="cx-buy-more">
          {available ? (
            <button
              type="button"
              className="cx-btn cx-btn--accent cx-buy-more__now"
              data-testid="buy-now"
              onClick={() => {
                onAdd();
                navigate(p('/checkout'));
              }}
            >
              <Icon name="bolt" />
              {c.buyNow}
            </button>
          ) : null}
          {wa ? (
            <a className="cx-btn cx-buy-more__wa" href={wa} target="_blank" rel="noopener noreferrer" data-testid="order-whatsapp">
              <WhatsAppGlyph size={22} className="wa-glyph" />
              {c.whatsapp}
            </a>
          ) : null}
        </div>
      ) : null}
      {methods.length ? (
        <div className="cx-paywith" aria-label={c.pay}>
          <Icon name="lock" />
          <span className="cx-paywith__label">{c.pay}</span>
          <ul>
            {methods.map((m) => (
              <li key={m}>
                <bdi>{m}</bdi>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}
