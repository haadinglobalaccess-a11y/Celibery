import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { ProductBuyMore, ProductPerks } from '../components/ProductBuyExtras';
import { ProductCard, ProductImage } from '../components/ProductCard';
import { ProductReviews, Stars } from '../components/ProductReviews';
import { AboutItem, BuyTogether, DesktopBuyBar, productFacts, ProductStory, SoldBy } from '../components/ProductSalesExtras';
import { ProductTrust } from '../components/ProductTrust';
import { RestockForm } from '../components/RestockForm';
import { GuideLinks } from '../components/GuideLinks';
import { Crumbs, ErrorState, NotFound, Price, ProductName, Quantity, Spinner } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { formatDate, L } from '../lib/format';
import { useApi } from '../lib/hooks';
import { absoluteUrl, useSeo } from '../lib/useSeo';
import { seoCopy } from '../lib/seoCopy';
import type { ProductDetail } from '../lib/types';
import { useCart } from '../state/cart';
import { useMoney } from '../state/currency';
import '../styles/phase5.css';
import { useSettings } from '../state/settings';
import { useWishlist } from '../state/wishlist';
import { storeCopy } from '../storefront/copy';
import { TheatreStage } from '../storefront/motion';
import { ProductRail } from '../storefront/ProductRail';
import { flyToCart, InteractiveProductGallery } from '../three-d';
import type { GalleryItem } from '../three-d/InteractiveProductGallery';

export default function ProductPage() {
  const { slug } = useParams();
  const { t, lang, p } = useI18n();
  const money = useMoney();
  const { data, error, loading, reload } = useApi<ProductDetail>(`/api/products/${slug}`);
  const cart = useCart();
  const wish = useWishlist();
  const settings = useSettings();
  const [qty, setQty] = useState(1);
  const [justAdded, setJustAdded] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const buyRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    setQty(1);
  }, [slug]);
  useEffect(() => {
    if (!justAdded) return;
    const id = setTimeout(() => setJustAdded(false), 1600);
    return () => clearTimeout(id);
  }, [justAdded]);

  const name = data ? L(data.name, lang) : '';
  const seoDescription =
    L(data?.seo?.description, lang) ||
    (data ? seoCopy.productDescription(lang, { name, text: L(data.shortDescription, lang) || L(data.description, lang), price: data.price, inStock: Boolean(data.available) }) : undefined);
  // schema.org Product built only from stored product data. Sample (demo) products are not real
  // offers, so they get none; ratings only appear once genuine approved reviews exist.
  const jsonLd =
    data && data.dataSource !== 'demo'
      ? {
          '@context': 'https://schema.org',
          '@type': 'Product',
          name,
          sku: data.sku,
          ...(data.model ? { mpn: data.model } : {}),
          brand: { '@type': 'Brand', name: 'CELIBERY' },
          ...(seoDescription ? { description: seoDescription } : {}),
          image: (data.images ?? []).map((i) => absoluteUrl(i.url)).filter(Boolean),
          offers: {
            '@type': 'Offer',
            url: window.location.href.split('?')[0],
            priceCurrency: settings?.commerce?.currency || 'SAR',
            price: (data.price / 100).toFixed(2),
            availability: data.available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
            itemCondition: 'https://schema.org/NewCondition',
          },
          ...(settings?.reviewsEnabled && data.reviews?.count
            ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: data.reviews.average, reviewCount: data.reviews.count, bestRating: 5, worstRating: 1 } }
            : {}),
        }
      : null;
  useSeo(L(data?.seo?.title, lang) || (name ? seoCopy.productTitle(lang, name) : ''), seoDescription, { type: 'product', image: data?.images?.[0]?.url, jsonLd, noindex: error?.status === 404 || data?.dataSource === 'demo' });

  if (error?.status === 404) return <NotFound />;
  if (error) return <ErrorState onRetry={reload} />;
  if (loading || !data) return <Spinner />;

  const category = typeof data.category === 'object' ? data.category : undefined;
  const productImages = data.images?.length ? data.images : [{ url: '', alt: data.name }];
  // One gallery: product photos, the product videos (after the main photo unless the admin placed
  // them after all photos), then the packaging photos (marked "Packaging").
  const photos: GalleryItem[] = productImages.map((image) => ({ kind: 'image', image }));
  const videos: GalleryItem[] = (data.videos ?? []).filter((v) => v.embedUrl || v.fileUrl).map((video) => ({ kind: 'video', video }));
  const packaging: GalleryItem[] = (data.packagingImages ?? []).filter((i) => i?.url).map((image) => ({ kind: 'image', image, packaging: true }));
  const at = data.videoPlacement === 'after_photos' ? photos.length : Math.min(1, photos.length);
  const galleryItems = [...photos.slice(0, at), ...videos, ...photos.slice(at), ...packaging];
  const maxQ = settings?.commerce?.maxQuantityPerItem ?? 10;
  const add = () => {
    cart.add(data, qty);
    setJustAdded(true);
    flyToCart(stageRef.current);
  };
  const inWish = wish.has(data._id);
  const c = storeCopy(lang);
  const { rows: specRows, highlights } = productFacts(data, lang, { capacity: t.shop.capacity, power: t.shop.power, connector: t.shop.connector, color: t.shop.color });
  const rated = settings?.reviewsEnabled && data.reviews?.count ? data.reviews : null;
  const reviews = settings?.reviewsEnabled && data.reviews && slug ? <ProductReviews slug={slug} summary={data.reviews} /> : null;

  return (
    <div className="has-sticky-buy cx-pdp">
      <section className="cx-pdp__hero">
        <div className="container">
          <Crumbs
            items={[
              { label: t.common.home, to: p('/') },
              ...(category ? [{ label: L(category.name, lang), to: p(`/c/${category.slug}`) }] : []),
              { label: name },
            ]}
          />
          {/* Marketplace layout: photos, what it is, and a buy box. On phones the buy box comes straight after the price. */}
          <div className="pdp cx-pdp__grid">
            <div className="cx-pdp__stage">
              <InteractiveProductGallery key={slug} items={galleryItems} name={name} category={category?.slug} stageRef={stageRef} />
            </div>

            <div className="pdp__info cx-pdp__info cx-pdp__head">
              {data.dataSource === 'demo' ? <div className="cx-note">{t.product.sampleNote}</div> : null}
              <div className="cx-pdp__kicker">
                {category ? (
                  <Link to={p(`/c/${category.slug}`)} className="cx-eyebrow">
                    {L(category.name, lang)}
                  </Link>
                ) : null}
                {data.series ? (
                  <Link className="cx-pdp__series" to={p(`/search?q=${encodeURIComponent(data.series)}`)}>
                    {t.product.series}: {data.series}
                  </Link>
                ) : null}
              </div>
              <h1 className="cx-pdp__title">
                <ProductName text={name} />
              </h1>
              {rated ? (
                <a href="#cx-reviews-title" className="cx-pdp__rating" data-testid="product-rating">
                  <Stars value={rated.average} label={t.reviews.average(rated.average.toFixed(1))} />
                  <strong className="ltr">{rated.average.toFixed(1)}</strong>
                  <span>{t.reviews.count(rated.count)}</span>
                </a>
              ) : null}
              <div className="cx-pdp__pricing">
                <div className="pdp__price cx-pdp__price">
                  {data.discountPercent ? <span className="cx-pdp__off ltr">-{data.discountPercent}%</span> : null}
                  <Price price={data.price} compareAt={data.compareAtPrice} />
                </div>
                <small className="cx-pdp__vat">{t.product.vatIncluded}</small>
              {data.bundle?.value && data.bundle.savings > 0 ? (
                <p className="cx-bundle-value" data-testid="bundle-value">
                  <span>{t.bundle.worth(money(data.bundle.value))}</span>
                  <strong>{t.bundle.save(money(data.bundle.savings))}</strong>
                </p>
              ) : null}
                {data.bundle ? (
                <p className="cx-bundle-note">
                  {[data.bundle.availableFrom && new Date(data.bundle.availableFrom) > new Date() ? t.bundle.from(formatDate(data.bundle.availableFrom, lang)) : '', data.bundle.availableUntil ? t.bundle.until(formatDate(data.bundle.availableUntil, lang)) : '', t.bundle.stockNote].filter(Boolean).join(' · ')}
                </p>
              ) : null}
                {data.offer && L(data.offer.title, lang) ? (
                <div className="cx-offer" data-testid="product-offer">
                  <span className="cx-offer__value">{data.offer.type === 'percent' ? t.offer.percent(data.offer.value) : t.offer.amount(money(data.offer.value))}</span>
                  <span className="cx-offer__title">{L(data.offer.title, lang)}</span>
                  <span className="cx-offer__terms">
                    {[
                      data.offer.minOrderTotal ? t.offer.minOrder(money(data.offer.minOrderTotal)) : '',
                      data.offer.eligibility === 'signed_in' ? t.offer.members : data.offer.eligibility === 'new_customers' ? t.offer.firstOrder : '',
                      data.offer.endsAt ? t.offer.ends(formatDate(data.offer.endsAt, lang)) : '',
                      t.offer.automatic,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
              ) : null}
              </div>
              {/* Admin-managed trust benefits (warranty, returns, delivery, support) */}
              <ProductTrust />
            </div>

            <aside className="cx-box" aria-label={t.product.addToCart}>
              <div className="cx-box__price">
                <Price price={data.price} compareAt={data.compareAtPrice} />
              </div>
              {data.available ? <ProductPerks price={data.price} /> : null}
              {data.available ? (
                <p className={`cx-box__stock ${data.lowStock ? 'is-low' : ''}`}>{data.lowStock ? t.product.lowStock : t.product.inStock}</p>
              ) : (
                <p className="cx-box__stock is-out">{t.product.outOfStock}</p>
              )}
              <div ref={buyRef} className="pdp__buy cx-buy">
                <div className="cx-box__qty">
                  <span aria-hidden="true">{t.product.quantity}</span>
                  <Quantity label={t.product.quantity} value={qty} onChange={setQty} max={maxQ} />
                </div>
                <button className={`cx-btn cx-btn--solid cx-buy__add ${justAdded ? 'is-added' : ''}`} disabled={!data.available} onClick={add} data-testid="add-to-cart">
                  <Icon name={justAdded ? 'check' : 'bag'} className="icon" />
                  {!data.available ? t.product.outOfStock : justAdded ? t.product.added : t.product.addToCart}
                </button>
              </div>
              <ProductBuyMore available={Boolean(data.available)} onAdd={add} name={name} sku={data.sku} qty={qty} />
              {!data.available && slug ? <RestockForm key={slug} slug={slug} /> : null}
              <SoldBy />
              <button type="button" className="cx-box__wish" aria-pressed={inWish} onClick={() => void wish.toggle(data._id)}>
                <Icon name="heart" />
                {inWish ? t.product.removeWishlist : t.product.addWishlist}
              </button>
            </aside>

            <div className="cx-pdp__about">
              {L(data.shortDescription, lang) ? <p className="cx-pdp__lead">{L(data.shortDescription, lang)}</p> : null}
              {highlights.length ? (
                <ul className="cx-highlights" data-testid="product-highlights">
                  {highlights.map(([k, v]) => (
                    <li key={k}>
                      <strong>
                        <bdi>{v}</bdi>
                      </strong>
                      <span>{k}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <AboutItem text={L(data.description, lang)} />
              <div className="pdp__meta cx-pdp__meta">
                {data.model ? (
                  <span>
                    {t.product.model} <span className="ltr">{data.model}</span>
                  </span>
                ) : null}
                <span>
                  {t.product.sku} <span className="ltr">{data.sku}</span>
                </span>
              </div>
            </div>
          </div>
          <BuyTogether key={data._id} product={data} category={category?.slug} />
        </div>
      </section>

      {/* Below-the-fold product story: animated by the theatre; the purchase area above is never hidden. */}
      <TheatreStage>
      {specRows.length || L(data.description, lang) ? (
        <section className="cx-pdp__section cx-info2" id="product-details">
          <div className={`container cx-info2__grid ${specRows.length && L(data.description, lang) ? '' : 'is-single'}`}>
            {specRows.length ? (
              <div className="cx-specs">
                <h2 className="cx-display">{t.product.specs}</h2>
                <dl className="cx-specs__list">
                  {specRows.map(([k, v], i) => (
                    <div key={`${k}-${i}`} className="cx-specs__row">
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}
            {/* Shown open: the description is what customers (and search engines) read before buying. */}
            {L(data.description, lang) ? (
              <div className="cx-overview">
                <h2 className="cx-display">{t.product.description}</h2>
                <div className="cx-overview__text">
                  <ProductStory text={L(data.description, lang)} />
                </div>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {data.isBundle && data.bundleContents.length ? (
        <section className="cx-pdp__section cx-inbox" aria-labelledby="cx-inbox-title">
          <div className="container cx-split">
            <div>
              <span className="cx-eyebrow">{c.inTheBox}</span>
              <h2 id="cx-inbox-title" className="cx-display">
                {t.product.inTheBox}
              </h2>
            </div>
            <ul className="cx-inbox__list" data-fx="stagger">
              {data.bundleContents.map((b, i) =>
                b.product ? (
                  <li key={i}>
                    <Link to={p(`/p/${b.product.slug}`)} className="cx-inbox__item">
                      <span className="cx-inbox__thumb">
                        <ProductImage src={b.product.images?.[0]?.url} image={b.product.images?.[0]} alt="" sizes="80px" />
                      </span>
                      <span className="cx-inbox__name">{L(b.product.name, lang)}</span>
                      <span className="cx-inbox__qty ltr">{b.quantity}×</span>
                    </Link>
                  </li>
                ) : null,
              )}
            </ul>
          </div>
        </section>
      ) : null}

      {rated ? reviews : null}

      <GuideLinks guides={data.guides} />
      {data.bundles.length ? (
        <section className="cx-pdp__section cx-pdp__more">
          <div className="container">
            <div className="cx-head">
              <h2 className="cx-display">{t.product.bundlesWith}</h2>
            </div>
            <ProductRail label={t.product.bundlesWith}>
              {data.bundles.map((b) => (
                <ProductCard key={b._id} product={b} />
              ))}
            </ProductRail>
          </div>
        </section>
      ) : null}
      {data.related.length ? (
        <section className="cx-pdp__section cx-pdp__more">
          <div className="container">
            <div className="cx-head">
              <h2 className="cx-display">{t.product.related}</h2>
            </div>
            <ProductRail label={t.product.related}>
              {data.related.map((r, i) => (
                <ProductCard key={r._id} product={r} categorySlug={category?.slug} index={i} sizes="(max-width: 639px) 74vw, (max-width: 1023px) 42vw, 25vw" />
              ))}
            </ProductRail>
          </div>
        </section>
      ) : null}

      {/* Nothing to read yet: the invitation to review comes after the products. */}
      {rated ? null : reviews}
      </TheatreStage>

      <DesktopBuyBar key={data._id} watch={buyRef}>
        <span className="cx-buybar__img">
          <ProductImage src={productImages[0].url} image={productImages[0]} alt="" category={category?.slug} sizes="52px" />
        </span>
        <span className="cx-buybar__name">{name}</span>
        <Price price={data.price} compareAt={data.compareAtPrice} />
        <button type="button" className="cx-btn cx-btn--solid" disabled={!data.available} onClick={add}>
          <Icon name={justAdded ? 'check' : 'bag'} className="icon" />
          {!data.available ? t.product.outOfStock : justAdded ? t.product.added : t.product.addToCart}
        </button>
      </DesktopBuyBar>

      {/* Sticky add-to-cart on phones (Saudi mobile-first recommendation) */}
      <div className="sticky-buy">
        <Price price={data.price} compareAt={data.compareAtPrice} />
        <button className="btn btn--primary" disabled={!data.available} onClick={add}>
          {data.available ? t.product.addToCart : t.product.outOfStock}
        </button>
      </div>
    </div>
  );
}
