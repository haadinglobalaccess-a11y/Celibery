import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n/I18n';
import { connectorLabel, formatInt, L } from '../lib/format';
import { useMediaQuery } from '../lib/media';
import type { Lang, ProductCardData } from '../lib/types';
import { useCart } from '../state/cart';
import { useWishlist } from '../state/wishlist';
import { flyToCart } from '../three-d/flyToCart';
import { ArtFrame, ProductImage } from './ArtFrame';
import { Icon } from './Icon';
import { Price, ProductName } from './ui';

export { ProductImage } from './ArtFrame';

/**
 * CELIBERY product card — the artwork sits complete in an ArtFrame (proportion set by its group, see
 * celibery.css "Art frames"), information below in a strict hierarchy (series · name · price). `tone="dark"` is used inside dark campaign sections.
 */
export function ProductCard({ product, categorySlug, index, tone = 'light', sizes, eager = false }: { product: ProductCardData; categorySlug?: string; index?: number; tone?: 'light' | 'dark'; sizes?: string; eager?: boolean }) {
  const { lang, t, p } = useI18n();
  const cart = useCart();
  const wish = useWishlist();
  const [justAdded, setJustAdded] = useState(false);
  const mediaRef = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => {
    if (!justAdded) return;
    const id = setTimeout(() => setJustAdded(false), 1400);
    return () => clearTimeout(id);
  }, [justAdded]);

  const name = L(product.name, lang);
  const inWish = wish.has(product._id);
  const cat = categorySlug ?? (typeof product.category === 'object' ? product.category?.slug : undefined);
  const href = p(`/p/${product.slug}`);
  // The hover image is only fetched where hover exists (desktop pointers) — never on touch devices.
  const canHover = useMediaQuery('(hover: hover) and (pointer: fine)');
  const alt = canHover && product.images?.[1]?.url ? product.images[1] : null;
  const specs = cardSpecs(product, name, lang);

  return (
    <article className={`cx-card ${tone === 'dark' ? 'cx-card--dark' : ''}`} data-testid="product-card" style={index !== undefined ? ({ '--i': index } as CSSProperties) : undefined}>
      <Link ref={mediaRef} to={href} className={`cx-card__media ${alt ? 'has-alt' : ''}`} tabIndex={-1} aria-hidden="true">
        <ArtFrame className="cx-card__img" src={product.images?.[0]?.url} image={product.images?.[0]} alt={L(product.images?.[0]?.alt, lang) || name} category={cat} sizes={sizes} eager={eager} />
        {alt ? (
          <span className="cx-card__img cx-card__img--alt">
            <ProductImage src={alt.url} image={alt} alt="" category={cat} sizes={sizes} />
          </span>
        ) : null}
      </Link>

      <div className="cx-card__badges">
        {product.discountPercent > 0 ? <span className="cx-tag cx-tag--accent">-{product.discountPercent}%</span> : null}
        {!product.available ? <span className="cx-tag cx-tag--ink">{t.product.outOfStock}</span> : product.lowStock ? <span className="cx-tag cx-tag--warn">{t.product.lowStock}</span> : null}
        {product.dataSource === 'demo' ? <span className="cx-tag cx-tag--sample">{t.product.sample}</span> : null}
      </div>

      <button type="button" className="cx-card__wish" aria-pressed={inWish} aria-label={inWish ? t.product.removeWishlist : t.product.addWishlist} onClick={() => void wish.toggle(product._id)}>
        <Icon name="heart" />
      </button>

      <div className="cx-card__body">
        {/* Series only (a customer-facing range name); internal model codes stay on the product page. */}
        {/* The brand itself is not a series: every product is CELIBERY, so repeating it is noise. */}
        {product.series && product.series.trim().toLowerCase() !== 'celibery' ? <span className="cx-card__meta">{product.series}</span> : null}
        <h3 className="cx-card__title">
          <Link to={href}>
            <ProductName text={name} />
          </Link>
        </h3>
        {specs ? <p className="cx-card__specs">{specs}</p> : null}
        <div className="cx-card__foot">
          <Price price={product.price} compareAt={product.compareAtPrice} />
          <button
            type="button"
            className={`cx-card__add cx-card__add--pill ${justAdded ? 'is-added' : ''}`}
            disabled={!product.available}
            // Starts with the visible wording (WCAG 2.5.3 Label in Name), then says which product.
            aria-label={`${!product.available ? t.product.outOfStock : justAdded ? t.product.added : t.product.addToCart}: ${name}`}
            onClick={() => {
              cart.add(product, 1);
              setJustAdded(true);
              // Let the tap paint first (badge, peek), then start the flight — keeps the interaction fast.
              const media = mediaRef.current;
              requestAnimationFrame(() => setTimeout(() => flyToCart(media), 0));
            }}
          >
            <Icon name={justAdded ? 'check' : 'bag'} />
            <span className="cx-card__add-label" aria-hidden="true">
              {!product.available ? t.product.outOfStock : justAdded ? t.product.added : t.product.addToCart}
            </span>
          </button>
        </div>
      </div>
    </article>
  );
}

/**
 * One quiet line of key specs under the name ("20,000mAh · 65W · USB-C"), from the product's filter
 * attributes. A figure the name already states (e.g. "60W" in the title) is not repeated.
 */
function cardSpecs(product: ProductCardData, name: string, lang: Lang) {
  const a = product.attributes;
  if (!a) return '';
  const squash = (s: string) => s.toLowerCase().replace(/[\s,.٬٫]/g, '');
  const title = squash(name);
  const parts: string[] = [];
  if (a.capacityMah && !title.includes(`${a.capacityMah}mah`)) parts.push(`${formatInt(a.capacityMah, lang)}mAh`);
  if (a.powerW && !title.includes(`${a.powerW}w`)) parts.push(`${a.powerW}W`);
  for (const c of (a.connectors ?? []).slice(0, 2)) {
    const label = connectorLabel(c, lang);
    if (!title.includes(squash(label))) parts.push(label);
  }
  return parts.join(' · ');
}

export function ProductGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="cx-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          <div className="skeleton" style={{ aspectRatio: '4 / 5', borderRadius: 16 }} />
          <div className="skeleton" style={{ height: 14, marginTop: 14, width: '80%' }} />
          <div className="skeleton" style={{ height: 14, marginTop: 8, width: '40%' }} />
        </div>
      ))}
    </div>
  );
}
