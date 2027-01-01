import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Icon, InlineArrow } from '../components/Icon';
import { Field, PayLogos } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { ApiError, get, post, uuid } from '../lib/api';
import { errorText } from '../lib/apiErrors';
import { draftStore, draftSync, loadDraft, optInToDraft, optOutOfDraft, type DraftPayload, type DraftStatus } from '../lib/checkoutDraft';
import { L } from '../lib/format';
import { checkoutTracking, trackShop, trackingActive } from '../lib/tracking';
import { useSeo } from '../lib/useSeo';
import type { Address, OrderView } from '../lib/types';
import { useAuth } from '../state/auth';
import { useCart } from '../state/cart';
import { useMoney } from '../state/currency';
import { useSettings } from '../state/settings';
import { useQuote } from '../state/useQuote';
import { storeCopy } from '../storefront/copy';
import { Summary } from './CartPage';

const SA_CITIES = ['Riyadh', 'Jeddah', 'Makkah', 'Madinah', 'Dammam', 'Khobar', 'Dhahran', 'Taif', 'Tabuk', 'Abha', 'Khamis Mushait', 'Buraidah', 'Hail', 'Jazan', 'Najran', 'Al Ahsa', 'Jubail', 'Yanbu', 'Al Kharj', 'Qatif'];
const SA_CITIES_AR = ['الرياض', 'جدة', 'مكة المكرمة', 'المدينة المنورة', 'الدمام', 'الخبر', 'الظهران', 'الطائف', 'تبوك', 'أبها', 'خميس مشيط', 'بريدة', 'حائل', 'جازان', 'نجران', 'الأحساء', 'الجبيل', 'ينبع', 'الخرج', 'القطيف'];

const phoneRx = /^(\+?966|0)?5\d{8}$/;
const emailRx = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Options = {
  paymentMethods: Record<string, boolean>;
  freeDelivery: boolean;
  freeDeliveryThreshold?: number | null;
  shippingAvailable?: boolean;
  shippingUnavailableMessage?: { ar: string; en: string };
  courier: string;
  estimatedDelivery: { ar: string; en: string };
};

/** Saves guest order access tokens so the customer can return to their order on this device. */
export function rememberOrder(orderNumber: string, token: string | null) {
  if (!token) return;
  try {
    const list = JSON.parse(localStorage.getItem('cel_orders') ?? '[]') as { orderNumber: string; token: string }[];
    localStorage.setItem('cel_orders', JSON.stringify([{ orderNumber, token }, ...list.filter((o) => o.orderNumber !== orderNumber)].slice(0, 20)));
  } catch {
    /* ignore */
  }
}
export function tokenFor(orderNumber: string) {
  try {
    return (JSON.parse(localStorage.getItem('cel_orders') ?? '[]') as { orderNumber: string; token: string }[]).find((o) => o.orderNumber === orderNumber)?.token ?? null;
  } catch {
    return null;
  }
}

const emptyAddress: Address = { fullName: '', phone: '', city: '', district: '', street: '', buildingNumber: '', postalCode: '', shortAddress: '', notes: '' };

export default function Checkout() {
  const { t, lang, p } = useI18n();
  const money = useMoney();
  const nav = useNavigate();
  const cart = useCart();
  const { user } = useAuth();
  const settings = useSettings();
  const [options, setOptions] = useState<Options | null>(null);
  const [saved, setSaved] = useState<Address[]>([]);
  const [contact, setContact] = useState({ name: '', email: '', phone: '' });
  const [addr, setAddr] = useState<Address>(emptyAddress);
  const [method, setMethod] = useState('');
  const [note, setNote] = useState('');
  const [saveAddress, setSaveAddress] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [cityForQuote, setCityForQuote] = useState('');
  const { quote, loading: quoteLoading, error: quoteError } = useQuote(method, contact.email, cityForQuote);
  useSeo(t.checkout.title, undefined, { noindex: true });
  /** Set once a saved checkout was restored, so a saved address never overwrites it. */
  const restoredRef = useRef(false);

  const isCustomer = user?.type === 'customer';

  useEffect(() => {
    get<Options>('/api/checkout/options').then(setOptions).catch(() => setOptions(null));
  }, []);
  useEffect(() => {
    if (!isCustomer || !user) return;
    setContact((c) => ({ name: c.name || user.name, email: c.email || user.email, phone: c.phone || user.phone || '' }));
    // One form: the account's name and mobile prefill the delivery details (a saved address replaces them).
    setAddr((s) => ({ ...s, fullName: s.fullName || user.name, phone: s.phone || user.phone || '' }));
    get<Address[]>('/api/me/addresses')
      .then((list) => {
        setSaved(list);
        const def = list.find((a) => a.isDefault) ?? list[0];
        if (def && !restoredRef.current) setAddr({ ...emptyAddress, ...def });
      })
      .catch(() => undefined);
  }, [isCustomer, user]);

  // One "begin checkout" per visit to this page.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !settings || !cart.items.length) return;
    started.current = true;
    trackShop('begin_checkout', cart.items.map((i) => ({ id: i.snapshot.sku ?? i.productId, name: i.snapshot.name.en, price: i.snapshot.price, quantity: i.quantity })));
  }, [settings, cart.items]);

  // Re-quote with the delivery city shortly after typing stops (COD city rules).
  useEffect(() => {
    const id = setTimeout(() => setCityForQuote(addr.city), 400);
    return () => clearTimeout(id);
  }, [addr.city]);
  const cityUnavailable = quote?.shippingUnavailableReason === 'city';
  const shippingPaused = options?.shippingAvailable === false || quote?.shippingAvailable === false;
  const codNote =
    options?.paymentMethods?.cod && quote && !quote.codAvailable
      ? { below_min: t.checkout.codBelowMin, above_max: t.checkout.codAboveMax, city: t.checkout.codCity }[quote.codUnavailableReason ?? ''] ?? ''
      : '';

  const methods = useMemo(() => {
    const m = options?.paymentMethods ?? {};
    return (['card', 'applepay', 'stcpay', 'tabby', 'cod'] as const).filter((k) => m[k] && (k !== 'cod' || quote?.codAvailable !== false));
  }, [options, quote?.codAvailable]);
  useEffect(() => {
    if (!method && methods.length) setMethod(methods[0]);
    if (method && methods.length && !methods.includes(method as (typeof methods)[number])) setMethod(methods[0]);
  }, [methods, method]);

  // One idempotency key per checkout attempt (protects against double-clicks and retries).
  const [idemKey] = useState(() => {
    try {
      const k = sessionStorage.getItem('cel_checkout_key');
      if (k) return k;
      const n = uuid();
      sessionStorage.setItem('cel_checkout_key', n);
      return n;
    } catch {
      return uuid();
    }
  });

  // -- Saved checkout (Admin > Abandoned checkouts; resume later) --
  const recoveryOn = settings?.checkoutRecovery?.enabled === true;
  const [optedOut, setOptedOut] = useState(() => draftStore.optedOut());
  const [draftStatus, setDraftStatus] = useState<DraftStatus>('idle');
  const [restoredNote, setRestoredNote] = useState(false);
  // Wait for a saved checkout before deciding that the bag is empty.
  const [restoring, setRestoring] = useState(() => !draftStore.optedOut() && Boolean(draftStore.token() || draftStore.pending()));
  const restoreTried = useRef(false);
  /** Saving starts with the customer's first edit, never from prefilled or default values alone. */
  const interacted = useRef(false);
  useEffect(() => draftSync.subscribe(setDraftStatus), []);
  // Never wait for a restore indefinitely (e.g. settings could not load): fall back to the normal page.
  useEffect(() => {
    if (!restoring) return;
    const id = setTimeout(() => setRestoring(false), 5000);
    return () => clearTimeout(id);
  }, [restoring]);
  useEffect(() => {
    if (restoreTried.current || !settings) return;
    restoreTried.current = true;
    if (!recoveryOn || draftStore.optedOut()) {
      setRestoring(false);
      return;
    }
    const pending = draftStore.pending(); // newest: typed on this device but maybe not yet on the server
    void loadDraft().then((saved) => {
      const pick = <T extends Record<string, string>>(local: T | undefined, server: T | undefined, key: keyof T) => (local?.[key] || server?.[key] || '') as string;
      const c = { name: pick(pending?.contact, saved?.contact, 'name'), email: pick(pending?.contact, saved?.contact, 'email'), phone: pick(pending?.contact, saved?.contact, 'phone') };
      const keys = ['fullName', 'phone', 'city', 'district', 'street', 'buildingNumber', 'postalCode', 'shortAddress'] as const;
      const a = Object.fromEntries(keys.map((k) => [k, pick(pending?.shippingAddress, saved?.shippingAddress, k)])) as Record<(typeof keys)[number], string>;
      const any = Object.values(c).some(Boolean) || Object.values(a).some(Boolean);
      if (any) {
        restoredRef.current = true;
        setContact((cur) => ({ name: c.name || cur.name, email: c.email || cur.email, phone: c.phone || cur.phone }));
        // Drafts saved by the earlier two-section form may hold the name/mobile only under contact.
        if (!a.fullName) a.fullName = c.name;
        if (!a.phone) a.phone = c.phone;
        setAddr((cur) => ({ ...cur, ...Object.fromEntries(keys.filter((k) => a[k]).map((k) => [k, a[k]])), _id: undefined }));
        setRestoredNote(true);
      }
      const m = pending?.paymentMethod || saved?.paymentMethod;
      if (m) setMethod(m);
      const code = pending?.discountCode || saved?.discountCode;
      if (code && !cart.discountCode) cart.setDiscountCode(code);
      if (!cart.items.length && saved?.items.length) {
        cart.restore(saved.items.map((i) => ({ productId: i.productId, quantity: i.quantity, snapshot: { slug: i.slug, name: i.name, image: i.image, price: i.price, model: i.model } })));
      }
      setRestoring(false);
      if (pending) void draftSync.flush(); // changes the device never managed to send
    });
  }, [settings, recoveryOn, cart]);

  const draftPayload: DraftPayload = {
    items: cart.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
    // The checkout asks for name and mobile once (delivery details); the order's contact uses them.
    contact: { name: addr.fullName, email: contact.email, phone: addr.phone },
    shippingAddress: { fullName: addr.fullName, phone: addr.phone, city: addr.city, district: addr.district, street: addr.street, buildingNumber: addr.buildingNumber, postalCode: addr.postalCode, shortAddress: addr.shortAddress },
    paymentMethod: method,
    discountCode: cart.discountCode,
    lang,
  };
  const draftJson = JSON.stringify(draftPayload);
  useEffect(() => {
    if (!recoveryOn || optedOut || submitted || restoring || !interacted.current) return;
    draftSync.schedule(JSON.parse(draftJson) as DraftPayload);
  }, [draftJson, recoveryOn, optedOut, submitted, restoring]);

  if (restoring && !cart.items.length && !submitted) return <div className="container cx-checkout" aria-busy="true" />;
  if (!cart.items.length && !submitted) return <Navigate to={p('/cart')} replace />;

  const validate = () => {
    const e: Record<string, string> = {};
    const req = t.common.required;
    if (addr.fullName.trim().length < 2) e.fullName = req;
    if (!emailRx.test(contact.email.trim())) e.email = req;
    if (!phoneRx.test(addr.phone.replace(/\s/g, ''))) e.addrPhone = t.checkout.phoneHint;
    if (addr.city.trim().length < 2) e.city = req;
    if (addr.district.trim().length < 2) e.district = req;
    if (addr.street.trim().length < 2) e.street = req;
    if (addr.postalCode && !/^\d{5}$/.test(addr.postalCode)) e.postalCode = '12345';
    if (addr.shortAddress && !/^[A-Za-z]{4}\d{4}$/.test(addr.shortAddress)) e.shortAddress = 'ABCD1234';
    if (!method) e.method = req;
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    setServerError(null);
    if (!validate()) {
      document.querySelector('[aria-invalid="true"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    // Cancel a queued autosave before the order is sent: arriving after the order has converted this
    // checkout, it would open a new "in progress" one for a customer who has already ordered.
    draftSync.reset();
    setBusy(true);
    await draftSync.idle(); // a save already on its way finishes first (usually instant)
    try {
      const res = await post<{ order: OrderView; accessToken: string | null; redirectUrl: string | null; paymentError?: string }>('/api/checkout', {
        idempotencyKey: idemKey,
        items: cart.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
        contact: { name: addr.fullName.trim(), email: contact.email.trim(), phone: addr.phone.replace(/\s/g, '') },
        shippingAddress: {
          fullName: addr.fullName.trim(),
          phone: addr.phone.replace(/\s/g, ''),
          city: addr.city.trim(),
          district: addr.district.trim(),
          street: addr.street.trim(),
          buildingNumber: addr.buildingNumber.trim(),
          postalCode: addr.postalCode.trim(),
          shortAddress: addr.shortAddress.trim(),
          notes: addr.notes.trim(),
        },
        paymentMethod: method,
        discountCode: cart.discountCode || undefined,
        customerNote: note,
        lang,
        saveAddress: isCustomer && saveAddress && !addr._id,
        tracking: checkoutTracking(),
        // Links the saved checkout to this order (it is then shown as converted).
        draftToken: recoveryOn && !optedOut ? (draftStore.token() ?? undefined) : undefined,
      });
      const { order, accessToken, redirectUrl } = res;
      rememberOrder(order.orderNumber, accessToken);
      draftSync.reset();
      draftStore.finish();
      try {
        sessionStorage.removeItem('cel_checkout_key');
      } catch {
        /* ignore */
      }
      // Router navigation may be deferred; clearing the cart must not redirect back to /cart.
      setSubmitted(true);
      cart.clear();
      const token = accessToken ?? tokenFor(order.orderNumber);
      // Measurement tags report page addresses: the order's access token stays on the device then.
      const keepPrivate = trackingActive() && tokenFor(order.orderNumber) !== null;
      const ret = p(`/checkout/return?order=${order.orderNumber}${token && !keepPrivate ? `&token=${token}` : ''}`);
      if (redirectUrl) {
        const u = new URL(redirectUrl, window.location.origin);
        if (u.origin === window.location.origin) nav(u.pathname + u.search);
        else window.location.assign(redirectUrl); // hosted payment page (MyFatoorah / Moyasar / Tabby)
      } else nav(ret + (method === 'cod' ? '&cod=1' : ''));
    } catch (e) {
      const err = e as ApiError;
      setServerError(errorText(err, t, lang));
      setBusy(false);
      // The order was not placed: keep saving the checkout as before.
      if (recoveryOn && !optedOut && interacted.current) draftSync.schedule(draftPayload);
    }
  };

  const cities = lang === 'ar' ? SA_CITIES_AR : SA_CITIES;
  const a = (k: keyof Address) => ({
    value: (addr[k] as string) ?? '',
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setAddr((s) => ({ ...s, [k]: e.target.value, _id: undefined })),
  });

  return (
    <div className="container cx-checkout">
      <div className="cx-pagehead">
        <span className="cx-eyebrow">{storeCopy(lang).secureCheckout}</span>
        <h1 className="cx-display cx-display--xl">{t.checkout.title}</h1>
        {!user ? (
          <p className="cx-pagehead__meta">
            {t.checkout.guestNote} <Link to={p('/login?next=/checkout')} style={{ textDecoration: 'underline' }}>{t.checkout.loginLink}</Link>
          </p>
        ) : null}
      </div>
      <form className="cart-layout" onSubmit={submit} onChangeCapture={() => (interacted.current = true)} noValidate>
        <div>
          {/* One short form: name and mobile are asked once (delivery details) and also used as the order
              contact; only the fields a courier needs are required, the rest sit under "More details". */}
          <section className="panel">
            <h2>
              <span className="step-num">1</span> {t.checkout.address}
            </h2>
            {saved.length ? (
              <div className="address-cards">
                <span className="label">{t.checkout.savedAddresses}</span>
                {saved.map((s) => (
                  <label key={s._id} className="pay-option">
                    <input type="radio" name="saved" checked={addr._id === s._id} onChange={() => setAddr({ ...emptyAddress, ...s })} />
                    <span>
                      {s.fullName} — {s.city}, {s.district}, {s.street}
                    </span>
                  </label>
                ))}
              </div>
            ) : null}
            <div className="form-grid form-grid--2">
              <Field label={t.checkout.name} error={errors.fullName}>
                <input className="input" autoComplete="shipping name" aria-invalid={!!errors.fullName} {...a('fullName')} name="fullName" />
              </Field>
              <Field label={t.checkout.phone} error={errors.addrPhone} hint={t.checkout.phoneHint}>
                <input className="input" type="tel" inputMode="tel" dir="ltr" autoComplete="shipping tel" aria-invalid={!!errors.addrPhone} {...a('phone')} name="addrPhone" />
              </Field>
              <Field label={t.checkout.email} error={errors.email} hint={storeCopy(lang).emailHint} className="span-2">
                <input className="input" type="email" autoComplete="email" dir="ltr" value={contact.email} aria-invalid={!!errors.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} name="email" />
              </Field>
              <Field label={t.checkout.city} error={errors.city}>
                <input className="input" list="sa-cities" autoComplete="shipping address-level2" aria-invalid={!!errors.city} {...a('city')} name="city" />
                <datalist id="sa-cities">
                  {cities.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </Field>
              <Field label={t.checkout.district} error={errors.district}>
                <input className="input" autoComplete="shipping address-level3" aria-invalid={!!errors.district} {...a('district')} name="district" />
              </Field>
              <Field label={t.checkout.street} error={errors.street} className="span-2">
                <input className="input" autoComplete="shipping address-line1" aria-invalid={!!errors.street} {...a('street')} name="street" />
              </Field>
            </div>
            <details className="checkout-more" open={Boolean(errors.postalCode || errors.shortAddress) || undefined}>
              <summary>{storeCopy(lang).moreDetails}</summary>
              <div className="form-grid form-grid--2">
                <Field label={t.checkout.building}>
                  <input className="input" inputMode="numeric" dir="ltr" {...a('buildingNumber')} name="buildingNumber" />
                </Field>
                <Field label={t.checkout.postal} error={errors.postalCode}>
                  <input className="input" inputMode="numeric" dir="ltr" autoComplete="shipping postal-code" aria-invalid={!!errors.postalCode} {...a('postalCode')} name="postalCode" />
                </Field>
                <Field label={t.checkout.shortAddress} error={errors.shortAddress}>
                  <input className="input" dir="ltr" aria-invalid={!!errors.shortAddress} {...a('shortAddress')} name="shortAddress" />
                </Field>
                <Field label={t.checkout.notes} className="span-2">
                  <textarea className="textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
                </Field>
              </div>
            </details>
            {restoredNote ? (
              <p className="alert alert--success" role="status" data-testid="draft-restored" style={{ marginTop: 12 }}>
                {t.checkout.draftRestored}
              </p>
            ) : null}
            {recoveryOn ? (
              <p className="muted" data-testid="draft-notice" style={{ fontSize: 12, marginTop: 12 }}>
                {optedOut ? t.checkout.draftOptedOut : t.checkout.draftNotice}{' '}
                <button
                  type="button"
                  className="link-btn"
                  data-testid={optedOut ? 'draft-optin' : 'draft-optout'}
                  onClick={() => {
                    if (optedOut) {
                      optInToDraft();
                      setOptedOut(false);
                      interacted.current = true;
                      draftSync.schedule(draftPayload);
                    } else {
                      setOptedOut(true);
                      void optOutOfDraft();
                    }
                  }}
                >
                  {optedOut ? t.checkout.draftOptIn : t.checkout.draftOptOut}
                </button>
                {!optedOut && (draftStatus === 'saving' || draftStatus === 'saved' || draftStatus === 'offline') ? (
                  <span aria-live="polite" data-testid="draft-status" data-status={draftStatus}>
                    {' · '}
                    {draftStatus === 'saving' ? t.checkout.draftSaving : draftStatus === 'saved' ? t.checkout.draftSaved : t.checkout.draftOffline}
                  </span>
                ) : null}
              </p>
            ) : null}
            {isCustomer && !addr._id ? (
              <label className="check" style={{ marginTop: 12 }}>
                <input type="checkbox" checked={saveAddress} onChange={(e) => setSaveAddress(e.target.checked)} /> {t.checkout.saveAddress}
              </label>
            ) : null}
            <div className="info-row" style={{ marginTop: 16 }}>
              <strong>
                {options?.freeDelivery !== false || (quote && quote.deliveryFee === 0) ? t.checkout.deliveryFree : t.checkout.delivery}
                {options?.freeDelivery === false && options.freeDeliveryThreshold && quote && quote.deliveryFee > 0 ? ` · ${t.checkout.freeFrom(money(options.freeDeliveryThreshold))}` : ''}
              </strong>
              <span className="muted">
                {options?.courier ? `· ${options.courier}` : ''} {L(options?.estimatedDelivery, lang) ? `· ${L(options?.estimatedDelivery, lang)}` : ''}
              </span>
            </div>
          </section>

          <section className="panel">
            <h2>
              <span className="step-num">2</span> {t.checkout.payment}
            </h2>
            {/* Cash on delivery is a real order: the test-mode note is only for the online methods. */}
            {settings?.payments?.sandbox && method !== 'cod' ? <p className="alert alert--warning">{t.checkout.sandboxNote}</p> : null}
            {methods.length ? (
              <div className="pay-options" role="radiogroup" aria-label={t.checkout.payment}>
                {methods.map((m) => (
                  <label key={m} className="pay-option" data-testid={`pay-${m}`}>
                    <input type="radio" name="method" value={m} checked={method === m} onChange={() => setMethod(m)} />
                    <span>{t.checkout.methods[m]}</span>
                    {/* Brand badges (public/payment-logos) beside each method; decorative — the label names the method. */}
                    {m === 'cod' ? (
                      <span className="pay-logos" aria-hidden="true">
                        <Icon name="cash" />
                      </span>
                    ) : (
                      <span className="pay-logos pay-brand-logos" aria-hidden="true">
                        {(m === 'card' ? ['mada', 'visa', 'mastercard'] : [m]).map((b) => (
                          <img key={b} src={`/payment-logos/${b}.svg`} alt="" width={36} height={24} />
                        ))}
                      </span>
                    )}
                  </label>
                ))}
              </div>
            ) : options ? (
              <p className="alert alert--error">{t.checkout.noMethods}</p>
            ) : (
              <div className="skeleton" style={{ height: 120 }} />
            )}
            {codNote ? <p className="muted" style={{ fontSize: 13 }}>{codNote}</p> : null}
            {errors.method ? <p className="error">{errors.method}</p> : null}
          </section>
        </div>

        <Summary quote={quote}>
          <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 16px', fontSize: 13 }}>
            {quote?.lines.map((l) => (
              <li key={l.productId} className="sum-row">
                <span>
                  {L(l.name, lang)} <span className="ltr muted">×{l.quantity}</span>
                </span>
                <span>{money(l.lineTotal)}</span>
              </li>
            ))}
          </ul>
          {quote?.zone ? (
            <p className="muted" style={{ fontSize: 13 }} data-testid="delivery-zone">
              {t.checkout.zoneDelivery(L(quote.zone.name, lang) || quote.zone.key, L(quote.zone.estimatedDelivery, lang))}
            </p>
          ) : null}
          {shippingPaused ? (
            <p className="alert alert--warning" role="alert">
              {cityUnavailable ? t.checkout.cityUnavailable : L(options?.shippingUnavailableMessage, lang) || t.checkout.shippingPaused}
            </p>
          ) : null}
          {serverError || quoteError ? (
            <p className="alert alert--error" role="alert">
              {serverError || quoteError} {serverError === t.cart.changed ? <Link to={p('/cart')}>{t.cart.title} <span className="cx-arrow" aria-hidden="true"><InlineArrow /></span></Link> : null}
            </p>
          ) : null}
          <button className="btn btn--primary btn--block btn--lg" disabled={busy || quoteLoading || Boolean(quoteError) || shippingPaused || !methods.length || !quote || Boolean(quote.issues.length)} data-testid="place-order">
            {busy ? t.checkout.processing : method === 'cod' ? t.checkout.placeOrderCod : t.checkout.placeOrder}
          </button>
          <p className="muted" style={{ fontSize: 12, marginTop: 12 }}>
            {t.checkout.agree}{' '}
            <span data-testid="checkout-policies">
              <Link to={p('/page/terms')} target="_blank" rel="noopener">{t.footer.terms}</Link>
              {' · '}
              <Link to={p('/page/privacy')} target="_blank" rel="noopener">{t.footer.privacy}</Link>
              {' · '}
              <Link to={p('/page/returns')} target="_blank" rel="noopener">{t.footer.returns}</Link>
            </span>
          </p>
          <PayLogos />
        </Summary>
      </form>
    </div>
  );
}
