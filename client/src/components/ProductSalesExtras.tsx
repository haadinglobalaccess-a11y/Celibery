import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n/I18n';
import { useApi } from '../lib/hooks';
import { colourName, connectorLabel, formatInt, L, listSep } from '../lib/format';
import type { Lang, ProductCardData, ProductDetail } from '../lib/types';
import { useCart } from '../state/cart';
import { useMoney } from '../state/currency';
import '../styles/productSales.css';
import { ProductImage } from './ProductCard';
import { RichText } from './RichText';
import { Price } from './ui';

const copy = {
  en: { together: 'Buy it together', thisItem: 'This item', total: 'Total', addAll: (n: number) => (n === 1 ? 'Add to cart' : `Add all ${n} to cart`), added: 'Added to cart', about: 'About this item', more: 'See full product details', soldBy: 'Sold by' },
  ar: { together: 'اشترِها معًا', thisItem: 'هذا المنتج', total: 'الإجمالي', addAll: (n: number) => (n === 1 ? 'أضف إلى السلة' : n === 2 ? 'أضف المنتجين إلى السلة' : `أضف المنتجات الـ${n} إلى السلة`), added: 'تمت الإضافة إلى السلة', about: 'عن هذا المنتج', more: 'عرض كل تفاصيل المنتج', soldBy: 'البائع' },
} satisfies Record<Lang, unknown>;

type Row = [label: string, value: string];

/** Structured attributes, each with the spec-table labels that already say the same thing. */
const COVERED = {
  capacity: /^capacity/i,
  power: /^(power|output|total output|rating)$/i,
  connector: /^(ports?|connection|connectors?|usb ports)$/i,
  color: /^colou?r$/i,
};

/**
 * One list of facts for a product: the written specs, plus the structured attributes the specs do not
 * already cover (so "Capacity" is never listed twice). `highlights` are the short ones shown beside
 * the price; the model code is left out there because it is printed in the line below.
 */
export function productFacts(data: ProductDetail, lang: Lang, labels: { capacity: string; power: string; connector: string; color: string }) {
  const specs = data.specs.filter((s) => L(s.label, lang) && L(s.value, lang));
  const covered = (re: RegExp) => specs.some((s) => re.test((s.label.en ?? '').trim()));
  const a = data.attributes;
  const attrs: Row[] = [];
  if (a?.capacityMah && !covered(COVERED.capacity)) attrs.push([labels.capacity, formatInt(a.capacityMah, lang)]);
  if (a?.powerW && !covered(COVERED.power)) attrs.push([labels.power, `${a.powerW}W`]);
  if (a?.connectors?.length && !covered(COVERED.connector)) attrs.push([labels.connector, a.connectors.map((c) => connectorLabel(c, lang)).join(listSep(lang))]);
  if (a?.color && !covered(COVERED.color)) attrs.push([labels.color, colourName(a.color.name, lang, a.color.key)]);
  const toRow = (s: ProductDetail['specs'][number]): Row => [L(s.label, lang), L(s.value, lang)];
  const isModel = (s: ProductDetail['specs'][number]) => /^model$/i.test((s.label.en ?? '').trim());
  const highlights = [...attrs, ...specs.filter((s) => !isModel(s)).map(toRow)].filter(([, v]) => v.length <= 34).slice(0, 6);
  return { rows: [...specs.filter(isModel).map(toRow), ...attrs, ...specs.filter((s) => !isModel(s)).map(toRow)], highlights };
}

/** Description: the opening text, then each "### " part as its own card, so buyers can scan for their question. */
export function ProductStory({ text }: { text: string }) {
  const [intro, ...parts] = text.split(/^### /m);
  return (
    <>
      {intro.trim() ? <RichText text={intro.trim()} /> : null}
      {parts.length ? (
        <div className="cx-qa" data-testid="product-story">
          {parts.map((part, i) => {
            const nl = part.indexOf('\n');
            const title = nl < 0 ? part : part.slice(0, nl);
            return (
              <section key={i} className="cx-qa__card">
                <h3>{title.trim()}</h3>
                {nl < 0 ? null : <RichText text={part.slice(nl).trim()} />}
              </section>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

/** What is commonly needed with each category; the first product found in each is offered. */
const PAIRS: Record<string, string[]> = {
  'power-banks': ['charging-adapters', 'cables'],
  'charging-adapters': ['cables', 'power-banks'],
  cables: ['charging-adapters', 'power-banks'],
  'car-essentials': ['cables', 'power-banks'],
  headphones: ['charging-adapters', 'power-banks'],
  'tech-essentials': ['charging-adapters', 'power-banks'],
};

/** This product with up to two in-stock products from the matching categories (lowest price first), and one total. */
export function BuyTogether({ product, category }: { product: ProductDetail; category?: string }) {
  const { lang, p } = useI18n();
  const money = useMoney();
  const cart = useCart();
  const c = copy[lang];
  const [first, second] = PAIRS[category ?? ''] ?? [];
  const url = (x?: string) => (x ? `/api/products?category=${x}&sort=price_asc&limit=6` : null);
  const a = useApi<ProductCardData[]>(url(first));
  const b = useApi<ProductCardData[]>(url(second));
  const [off, setOff] = useState<string[]>([]);
  const [added, setAdded] = useState(false);
  useEffect(() => {
    if (!added) return;
    const id = setTimeout(() => setAdded(false), 1800);
    return () => clearTimeout(id);
  }, [added]);
  const usable = (list: ProductCardData[] | null) => list?.find((x) => x.available && x._id !== product._id && x.dataSource === product.dataSource);
  const extras = [usable(a.data), usable(b.data)].filter((x): x is ProductCardData => Boolean(x));
  if (!product.available || !extras.length) return null;
  const items: ProductCardData[] = [product, ...extras];
  const chosen = items.filter((x) => !off.includes(x._id));
  return (
    <section className="cx-set" aria-labelledby="cx-set-title" data-testid="product-pairs">
      <h2 id="cx-set-title" className="cx-set__title">
        {c.together}
      </h2>
      <div className="cx-set__row">
        <ul className="cx-set__items">
          {items.map((x, i) => {
            const name = L(x.name, lang);
            const on = !off.includes(x._id);
            const image = <ProductImage src={x.images?.[0]?.url} image={x.images?.[0]} alt="" sizes="150px" />;
            return (
              <li key={x._id} className={`cx-set__item ${on ? '' : 'is-off'}`}>
                <span className="cx-set__img">
                  {image}
                  <input type="checkbox" checked={on} aria-label={name} onChange={() => setOff((o) => (on ? [...o, x._id] : o.filter((id) => id !== x._id)))} />
                </span>
                <span className="cx-set__text">
                  {i === 0 ? (
                    <span className="cx-set__name">
                      <strong>{c.thisItem}:</strong> {name}
                    </span>
                  ) : (
                    <Link to={p(`/p/${x.slug}`)} className="cx-set__name">
                      {name}
                    </Link>
                  )}
                  <Price price={x.price} compareAt={x.compareAtPrice} />
                </span>
              </li>
            );
          })}
        </ul>
        <div className="cx-set__buy">
          <p>
            {c.total}: <strong>{money(chosen.reduce((sum, x) => sum + x.price, 0))}</strong>
          </p>
          <button
            type="button"
            className="cx-btn cx-btn--solid"
            disabled={!chosen.length}
            onClick={() => {
              chosen.forEach((x) => cart.add(x, 1));
              setAdded(true);
            }}
          >
            {added ? c.added : c.addAll(chosen.length)}
          </button>
        </div>
      </div>
    </section>
  );
}

/** First sentence or two of a description part, or its first list points, as one line of plain text. */
function brief(body: string): string {
  const lines = body.split('\n').map((l) => l.trim().replace(/\*\*/g, '')).filter(Boolean);
  const list = lines.filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
  if (list.length) return list.slice(0, 3).join(' · ');
  const sentences = lines.join(' ').replace(/([.!?؟])\s+/g, '$1\n').split('\n');
  let out = sentences[0] ?? '';
  for (const s of sentences.slice(1)) {
    if (out.length + s.length > 170) break;
    out += ` ${s}`;
  }
  return out;
}

/** "About this item": the description in short points beside the photos; the full text is further down. */
export function AboutItem({ text }: { text: string }) {
  const { lang } = useI18n();
  const [intro, ...parts] = text.split(/^### /m);
  const points = parts.length
    ? parts.map((part) => {
        const [title, ...body] = part.split('\n');
        return { title: title.trim(), body: brief(body.join('\n')) };
      })
    : intro.split('\n').filter((l) => l.trim().startsWith('- ')).map((l) => ({ title: '', body: l.trim().slice(2).replace(/\*\*/g, '') }));
  if (!points.length) return null;
  return (
    <div className="cx-about" data-testid="about-item">
      <h2>{copy[lang].about}</h2>
      <ul>
        {points.slice(0, 5).map((x, i) => (
          <li key={i}>
            {x.title ? <strong>{/[?؟!:]$/.test(x.title) ? x.title : `${x.title}:`} </strong> : null}
            {x.body}
          </li>
        ))}
      </ul>
      <a href="#product-details">{copy[lang].more}</a>
    </div>
  );
}

export function SoldBy() {
  const { lang } = useI18n();
  return (
    <p className="cx-box__sold">
      <span>{copy[lang].soldBy}</span> <strong>CELIBERY</strong>
    </p>
  );
}

/** Large screens: once the buy buttons have scrolled away, the product and its price follow along. */
export function DesktopBuyBar({ watch, children }: { watch: RefObject<HTMLElement>; children: ReactNode }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el = watch.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setShow(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, [watch]);
  return show ? (
    <div className="cx-buybar" data-testid="desktop-buy-bar">
      {children}
    </div>
  ) : null;
}
