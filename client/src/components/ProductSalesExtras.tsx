import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n/I18n';
import { useApi } from '../lib/hooks';
import { colourName, connectorLabel, formatInt, L, listSep } from '../lib/format';
import type { Lang, ProductCardData, ProductDetail } from '../lib/types';
import { useCart } from '../state/cart';
import '../styles/productSales.css';
import { Icon } from './Icon';
import { ProductImage } from './ProductCard';
import { RichText } from './RichText';
import { Price } from './ui';

const copy = {
  en: { pairs: 'Goes well with this', add: 'Add', added: 'Added' },
  ar: { pairs: 'يكمل طلبك', add: 'أضف', added: 'تمت الإضافة' },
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
  const highlights = [...attrs, ...specs.filter((s) => !isModel(s)).map(toRow)].filter(([, v]) => v.length <= 26).slice(0, 4);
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

/** Up to two in-stock products from the matching categories, lowest price first, added with one tap. */
export function ProductPairs({ product, category }: { product: ProductDetail; category?: string }) {
  const { lang } = useI18n();
  const [first, second] = PAIRS[category ?? ''] ?? [];
  const url = (c?: string) => (c ? `/api/products?category=${c}&sort=price_asc&limit=6` : null);
  const a = useApi<ProductCardData[]>(url(first));
  const b = useApi<ProductCardData[]>(url(second));
  const usable = (list: ProductCardData[] | null) => list?.find((x) => x.available && x._id !== product._id && x.dataSource === product.dataSource);
  const items = [usable(a.data), usable(b.data)].filter((x): x is ProductCardData => Boolean(x));
  if (!items.length) return null;
  return (
    <section className="cx-pairs" aria-label={copy[lang].pairs} data-testid="product-pairs">
      <h2 className="cx-pairs__title">{copy[lang].pairs}</h2>
      <ul>
        {items.map((x) => (
          <PairRow key={x._id} product={x} />
        ))}
      </ul>
    </section>
  );
}

function PairRow({ product }: { product: ProductCardData }) {
  const { lang, p } = useI18n();
  const cart = useCart();
  const [added, setAdded] = useState(false);
  useEffect(() => {
    if (!added) return;
    const id = setTimeout(() => setAdded(false), 1600);
    return () => clearTimeout(id);
  }, [added]);
  const name = L(product.name, lang);
  const label = added ? copy[lang].added : copy[lang].add;
  return (
    <li className="cx-pairs__row">
      <Link to={p(`/p/${product.slug}`)} className="cx-pairs__link">
        <span className="cx-pairs__img">
          <ProductImage src={product.images?.[0]?.url} image={product.images?.[0]} alt="" sizes="64px" />
        </span>
        <span className="cx-pairs__text">
          <span className="cx-pairs__name">{name}</span>
          <Price price={product.price} compareAt={product.compareAtPrice} />
        </span>
      </Link>
      <button
        type="button"
        className={`cx-pairs__add ${added ? 'is-added' : ''}`}
        aria-label={`${label}: ${name}`}
        onClick={() => {
          cart.add(product, 1);
          setAdded(true);
        }}
      >
        <Icon name={added ? 'check' : 'plus'} />
        {label}
      </button>
    </li>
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
