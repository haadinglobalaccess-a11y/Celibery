import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { CompareTable } from '../components/CompareTable';
import { CategoryGuide } from '../components/CategoryGuide';
import { GuideLinks } from '../components/GuideLinks';
import { ProductCard, ProductGridSkeleton } from '../components/ProductCard';
import { Crumbs, EmptyState, ErrorState, NotFound } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { qs } from '../lib/api';
import { isFresh, loadPublic, peekPublic, type ApiResult } from '../lib/swr';
import { colourName, connectorLabel, formatInt, L, placeholderFor } from '../lib/format';
import { cloudinaryAt, responsiveImg } from '../lib/media';
import { useApi, useCached } from '../lib/hooks';
import { useSeo } from '../lib/useSeo';
import { categoryFacts, seoCopy } from '../lib/seoCopy';
import type { Category, Collection, CompareRow, Facets, Guide, ProductCardData } from '../lib/types';
import { storeCopy } from '../storefront/copy';
import { TrustStrip } from '../storefront/TrustStrip';

type Mode = 'all' | 'category' | 'search' | 'collection';

function FiltersPanel({ facets, params, set, setRange }: { facets: Facets; params: URLSearchParams; set: (k: string, v: string | null) => void; setRange: (min: string, max: string) => void }) {
  const { t, lang } = useI18n();
  const list = (k: string) => (params.get(k) ?? '').split(',').filter(Boolean);
  const toggle = (k: string, v: string) => {
    const cur = list(k);
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    set(k, next.length ? next.join(',') : null);
  };
  const [min, setMin] = useState(params.get('minPrice') ?? '');
  const [max, setMax] = useState(params.get('maxPrice') ?? '');
  useEffect(() => {
    setMin(params.get('minPrice') ?? '');
    setMax(params.get('maxPrice') ?? '');
  }, [params]);

  return (
    <div>
      {facets.price ? (
        <div className="cx-fgroup">
          <h3>{t.shop.price}</h3>
          <form
            className="cx-price-range"
            onSubmit={(e) => {
              e.preventDefault();
              setRange(min, max);
            }}
          >
            <input className="cx-field" inputMode="numeric" aria-label={t.shop.min} placeholder={facets.price.max ? `${t.shop.min} ${Math.floor(facets.price.min / 100)}` : t.shop.min} value={min} onChange={(e) => setMin(e.target.value.replace(/[^\d.]/g, ''))} />
            <input className="cx-field" inputMode="numeric" aria-label={t.shop.max} placeholder={facets.price.max ? `${t.shop.max} ${Math.ceil(facets.price.max / 100)}` : t.shop.max} value={max} onChange={(e) => setMax(e.target.value.replace(/[^\d.]/g, ''))} />
            <button className="cx-btn cx-btn--solid cx-btn--sm">{t.shop.apply}</button>
          </form>
        </div>
      ) : null}
      {facets.capacity?.length ? (
        <div className="cx-fgroup">
          <h3>{t.shop.capacity}</h3>
          <div className="cx-chips">
            {facets.capacity.map((c) => (
              <button key={c.value} className="cx-chip" aria-pressed={list('capacity').includes(String(c.value))} onClick={() => toggle('capacity', String(c.value))}>
                <span className="ltr">{formatInt(c.value, lang)}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {facets.power?.length ? (
        <div className="cx-fgroup">
          <h3>{t.shop.power}</h3>
          <div className="cx-chips">
            {facets.power.map((c) => (
              <button key={c.value} className="cx-chip" aria-pressed={list('power').includes(String(c.value))} onClick={() => toggle('power', String(c.value))}>
                <span className="ltr">{c.value}W</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {facets.connector?.length ? (
        <div className="cx-fgroup">
          <h3>{t.shop.connector}</h3>
          <div className="cx-chips">
            {facets.connector.map((c) => (
              <button key={c.value} className="cx-chip" aria-pressed={list('connector').includes(c.value)} onClick={() => toggle('connector', c.value)}>
                {connectorLabel(c.value, lang)}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {facets.color?.length ? (
        <div className="cx-fgroup">
          <h3>{t.shop.color}</h3>
          <div className="cx-chips">
            {facets.color.map((c) => (
              <button key={c.value} className="cx-chip" aria-pressed={list('color').includes(c.value)} onClick={() => toggle('color', c.value)}>
                {c.hex ? <span className="swatch" style={{ background: c.hex }} /> : null}
                {colourName(c.name, lang, c.value)}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {facets.availability ? (
        <div className="cx-fgroup">
          <h3>{t.shop.availability}</h3>
          <label className="cx-check">
            <input type="checkbox" checked={params.get('inStock') === '1'} onChange={(e) => set('inStock', e.target.checked ? '1' : null)} />
            {t.shop.inStockOnly}
          </label>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Category navigation above listings: "All" plus every category, each with its image. Uses the small
 * category list (/api/categories, ~1 KB) rather than the whole homepage payload, and keeps its row
 * reserved while loading so the products below never jump when it appears (layout shift).
 */
function CategoryNav({ current }: { current?: string }) {
  const { t, lang, p } = useI18n();
  const c = storeCopy(lang);
  const { data: categories, error } = useCached<Category[]>('/api/categories');
  if (error || (categories && !categories.length)) return null;
  if (!categories) return <div className="cx-catnav cx-catnav--pending" aria-hidden="true" />;
  const data = { categories };
  return (
    <nav className="cx-catnav" aria-label={t.home.categories}>
      <Link to={p('/shop')} className="cx-catnav__item" aria-current={!current ? 'page' : undefined}>
        <span className="cx-catnav__all" aria-hidden="true">
          <Icon name="grid" />
        </span>
        <span>{c.all}</span>
      </Link>
      {data.categories.map((cat) => (
        <Link key={cat._id} to={p(`/c/${cat.slug}`)} className="cx-catnav__item" aria-current={cat.slug === current ? 'page' : undefined}>
          <span className="cx-catnav__media">
            <img src={cloudinaryAt(cat.image?.url, 160) || placeholderFor(cat.slug)} alt="" loading="lazy" decoding="async" width={40} height={40} />
          </span>
          <span>{L(cat.name, lang)}</span>
        </Link>
      ))}
    </nav>
  );
}

const DARK = new Set(['obsidian', 'graphite', 'midnight', 'studio']);

/** The current filters with another page number (page 1 has no parameter). */
function pageSearch(params: URLSearchParams, n: number) {
  const next = new URLSearchParams(params);
  if (n > 1) next.set('page', String(n));
  else next.delete('page');
  const s = next.toString();
  return s ? `?${s}` : '';
}

export default function Shop({ mode, collectionSlug }: { mode: Mode; collectionSlug?: string }) {
  const { t, lang, p } = useI18n();
  const { slug } = useParams();
  const [params, setParams] = useSearchParams();
  const [drawer, setDrawer] = useState(false);
  const colSlug = collectionSlug ?? (mode === 'collection' ? slug : undefined);
  const q = params.get('q') ?? '';

  const cat = useApi<{ category: Category; facets: Facets; compare?: CompareRow[]; guides?: Guide[] }>(mode === 'category' && slug ? `/api/categories/${slug}` : null);
  const col = useApi<Collection>(colSlug ? `/api/collections/${colSlug}` : null);

  const query = useMemo(
    () =>
      qs({
        category: mode === 'category' ? slug : undefined,
        collection: colSlug,
        q: mode === 'search' ? q : undefined,
        sort: params.get('sort') ?? undefined,
        page: params.get('page') ?? undefined,
        minPrice: params.get('minPrice') ?? undefined,
        maxPrice: params.get('maxPrice') ?? undefined,
        capacity: params.get('capacity') ?? undefined,
        power: params.get('power') ?? undefined,
        connector: params.get('connector') ?? undefined,
        color: params.get('color') ?? undefined,
        inStock: params.get('inStock') ?? undefined,
        lang,
        limit: 24,
      }),
    [mode, slug, colSlug, q, params, lang],
  );

  const [state, setState] = useState<{ items: ProductCardData[]; total: number; pages: number; loading: boolean; error: boolean }>({ items: [], total: 0, pages: 1, loading: true, error: false });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (mode === 'search' && !q) {
      setState({ items: [], total: 0, pages: 1, loading: false, error: false });
      return;
    }
    // Listings come from the shared public cache (lib/swr.ts): a listing seen or prefetched before
    // shows at once and is refreshed in the background. `alive` drops answers for an outdated query.
    const path = `/api/products${query}`;
    let alive = true;
    const apply = (r: ApiResult<ProductCardData[]>) =>
      setState({ items: r.data, total: Number(r.meta?.total ?? 0), pages: Number(r.meta?.pages ?? 1), loading: false, error: false });
    const hit = peekPublic<ProductCardData[]>(path);
    if (hit) apply(hit);
    else setState((s) => ({ ...s, loading: true, error: false }));
    if (!(hit && isFresh(path) && nonce === 0)) {
      loadPublic<ProductCardData[]>(path)
        .then((r) => {
          if (alive && r !== hit) apply(r);
        })
        .catch(() => {
          if (alive && !hit) setState((s) => ({ ...s, loading: false, error: true }));
        });
    }
    return () => {
      alive = false;
    };
  }, [query, mode, q, nonce]);

  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v === null) next.delete(k);
    else next.set(k, v);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: k !== 'page' });
  };
  const clearFilters = () => {
    const next = new URLSearchParams();
    if (q) next.set('q', q);
    setParams(next);
  };
  const setRange = (min: string, max: string) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of [['minPrice', min], ['maxPrice', max]]) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    next.delete('page');
    setParams(next, { replace: true });
  };

  // Filters depend on the category (Q18). "All products" and search only offer price + availability.
  const facets: Facets = mode === 'category' ? (cat.data?.facets ?? {}) : { price: { min: 0, max: 0 }, availability: true };

  const title =
    mode === 'category'
      ? L(cat.data?.category.name, lang)
      : mode === 'collection'
        ? L(col.data?.title, lang)
        : mode === 'search'
          ? t.shop.searchFor(q)
          : t.shop.title;
  // Same title and description formulas as the server render for crawlers (lib/seoCopy.ts).
  const { data: allCategories } = useCached<Category[]>('/api/categories');
  const catSeo = cat.data?.category.seo;
  const seoTitle =
    mode === 'category'
      ? L(catSeo?.title, lang) || (title ? seoCopy.categoryTitle(lang, title, slug) : '')
      : mode === 'all'
        ? seoCopy.shopTitle(lang)
        : title;
  const seoDescription =
    mode === 'category'
      ? L(catSeo?.description, lang) || L(cat.data?.category.description, lang) || (title ? seoCopy.categoryDescription(lang, title, categoryFacts(cat.data?.facets), slug) : undefined)
      : mode === 'all'
        ? seoCopy.shopDescription(lang, (allCategories ?? []).map((x) => L(x.name, lang)))
        : mode === 'collection'
          ? L(col.data?.description, lang) || (colSlug === 'bundles' ? t.home.bundlesText : title ? seoCopy.collectionDescription(lang, title, col.data?.products?.length) : undefined)
          : undefined;
  // Page 2, 3… are their own pages (self-canonical); filters and sorting fold into the plain listing.
  const pageNo = Math.max(1, Math.floor(Number(params.get('page') ?? 1)) || 1);
  useSeo(seoTitle || t.shop.title, seoDescription, {
    canonicalQuery: mode !== 'search' && pageNo > 1 ? `?page=${pageNo}` : '',
    noindex:
      mode === 'search' ||
      (mode === 'category' && cat.error?.status === 404) ||
      Boolean(colSlug && col.error?.status === 404) ||
      // /collection/bundles repeats /bundles (the indexed address); an empty collection is a thin page.
      (mode === 'collection' && !collectionSlug && slug === 'bundles') ||
      (mode === 'collection' && col.data !== undefined && col.data !== null && !col.data.products?.length),
    image: mode === 'category' ? cat.data?.category.image?.url : mode === 'collection' ? col.data?.image?.url : undefined,
  });

  if ((mode === 'category' && cat.error?.status === 404) || (colSlug && col.error?.status === 404)) return <NotFound />;

  const page = Number(params.get('page') ?? 1);
  const activeFilters = ['minPrice', 'maxPrice', 'capacity', 'power', 'connector', 'color', 'inStock'].some((k) => params.get(k));

  const sc = storeCopy(lang);
  // Listing headers use the studio backdrop of the CELIBERY product photography (one identity with the
  // product cards and photos); the rest of the shopping page stays light.
  const tone = 'studio';
  const description = mode === 'category' ? L(cat.data?.category.description, lang) : mode === 'collection' ? L(col.data?.description, lang) : '';
  const visual = mode === 'category' ? cat.data?.category.image?.url || (slug ? placeholderFor(slug) : '') : mode === 'collection' ? col.data?.image?.url || '' : '';
  const eyebrow = mode === 'category' ? sc.categoryEyebrow : mode === 'collection' ? sc.collectionPageEyebrow : mode === 'search' ? sc.searchEyebrow : sc.shopEyebrow;

  return (
    <div className="cx-shop">
      <header className={`cx-listhead cx-tone-${tone} ${DARK.has(tone) ? 'is-dark' : ''} ${visual ? 'has-visual' : ''}`}>
        <div className="container cx-listhead__inner">
          <div className="cx-listhead__copy">
            <Crumbs items={[{ label: t.common.home, to: p('/') }, ...(mode !== 'all' ? [{ label: t.nav.allProducts, to: p('/shop') }] : []), { label: title || '…' }]} />
            <span className="cx-eyebrow">{eyebrow}</span>
            <h1 key={title} className="cx-display cx-display--xl">
              {title || ' '}
            </h1>
            {description ? <p className="cx-lead">{description}</p> : null}
            {mode === 'search' ? (
              <form role="search" className="cx-results-search" onSubmit={event => {
                event.preventDefault();
                set('q', String(new FormData(event.currentTarget).get('q') || '').trim() || null);
              }}>
                <input key={q} className="input" type="search" name="q" defaultValue={q} aria-label={t.nav.search} placeholder={t.nav.searchPlaceholder} />
                <button className="cx-btn cx-btn--solid" type="submit" aria-label={t.nav.search}><Icon name="search" /></button>
              </form>
            ) : null}
          </div>
          {visual ? (
            <div className="cx-listhead__visual">
              <span className="cx-listhead__halo" aria-hidden="true" />
              <img {...responsiveImg(visual, '(max-width: 959px) 70vw, 36vw', [480, 800, 1200])} alt={title} decoding="async" {...{ fetchpriority: 'high' }} />
            </div>
          ) : null}
        </div>
      </header>
      <TrustStrip />

      <div className="container">
        {mode === 'all' || mode === 'category' ? <CategoryNav current={mode === 'category' ? slug : undefined} /> : null}
        <div className="cx-shop__body">
          <aside className="cx-filters" aria-label={t.shop.filters}>
            <div className="cx-filters__head">
              <Icon name="filter" />
              <strong>{t.shop.filters}</strong>
            </div>
            <FiltersPanel facets={facets} params={params} set={set} setRange={setRange} />
            {activeFilters ? (
              <button className="cx-btn cx-btn--ghost cx-btn--sm cx-filters__clear" onClick={clearFilters}>
                {t.shop.clear}
              </button>
            ) : null}
          </aside>
          <section aria-live="polite" className="cx-shop__results">
            <div className="cx-toolbar">
              <span className="cx-toolbar__count" data-testid="result-count">
                {state.loading ? t.common.loading : t.shop.results(state.total)}
              </span>
              <div className="cx-toolbar__actions">
                <button className="cx-btn cx-btn--ghost cx-btn--sm cx-filters-btn" onClick={() => setDrawer(true)}>
                  <Icon name="filter" /> {t.shop.filters}
                  {activeFilters ? <span className="cx-dot" aria-hidden="true" /> : null}
                </button>
                <label className="sr-only" htmlFor="sort">
                  {t.shop.sort}
                </label>
                <select id="sort" className="cx-select" value={params.get('sort') ?? 'featured'} onChange={(e) => set('sort', e.target.value === 'featured' ? null : e.target.value)}>
                  {Object.entries(t.shop.sortOptions).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {state.error ? (
              <ErrorState onRetry={() => setNonce((n) => n + 1)} />
            ) : state.loading && !state.items.length ? (
              <ProductGridSkeleton count={6} />
            ) : state.items.length === 0 ? (
              <EmptyState
                icon="search"
                title={t.shop.empty}
                text={t.shop.emptyHint}
                action={
                  activeFilters ? (
                    <button className="cx-btn cx-btn--ghost" onClick={clearFilters}>
                      {t.shop.clear}
                    </button>
                  ) : (
                    <Link className="cx-btn cx-btn--solid" to={p('/shop')}>
                      {t.nav.allProducts}
                    </Link>
                  )
                }
              />
            ) : (
              <div className="cx-grid" style={{ opacity: state.loading ? 0.6 : 1, transition: 'opacity .2s' }}>
                {state.items.map((pr, i) => (
                  <ProductCard key={pr._id} product={pr} categorySlug={mode === 'category' ? slug : undefined} index={i} eager={i < 4} sizes="(max-width: 767px) 50vw, (max-width: 1279px) 30vw, 22vw" />
                ))}
              </div>
            )}
            {state.pages > 1 ? (
              <nav className="cx-pager" aria-label={t.a11y.pagination}>
                {/* Real links (crawlers follow them to every product); disabled ends stay buttons. */}
                {page > 1 ? (
                  <Link className="cx-btn cx-btn--ghost cx-btn--sm" to={{ search: pageSearch(params, page - 1) }} rel="prev">
                    {t.shop.prev}
                  </Link>
                ) : (
                  <button className="cx-btn cx-btn--ghost cx-btn--sm" disabled>
                    {t.shop.prev}
                  </button>
                )}
                <span>{t.shop.page(page, state.pages)}</span>
                {page < state.pages ? (
                  <Link className="cx-btn cx-btn--ghost cx-btn--sm" to={{ search: pageSearch(params, page + 1) }} rel="next">
                    {t.shop.next}
                  </Link>
                ) : (
                  <button className="cx-btn cx-btn--ghost cx-btn--sm" disabled>
                    {t.shop.next}
                  </button>
                )}
              </nav>
            ) : null}
          </section>
        </div>
      </div>
      {mode === 'category' && !activeFilters ? <CompareTable rows={cat.data?.compare} /> : null}
      {mode === 'category' ? <CategoryGuide category={cat.data?.category} /> : null}
      {mode === 'category' ? <GuideLinks guides={cat.data?.guides} /> : null}
      {drawer ? (
        <>
          <div className="overlay" onClick={() => setDrawer(false)} />
          <aside className="drawer drawer--3d" role="dialog" aria-modal="true" aria-label={t.shop.filters}>
            <div className="drawer__head">
              <strong>{t.shop.filters}</strong>
              <button className="icon-btn" aria-label={t.nav.close} onClick={() => setDrawer(false)}>
                <Icon name="close" />
              </button>
            </div>
            <div className="drawer__body">
              <FiltersPanel facets={facets} params={params} set={set} setRange={setRange} />
            </div>
            <div className="drawer__foot" style={{ display: 'flex', gap: 8 }}>
              <button className="cx-btn cx-btn--ghost" onClick={clearFilters}>
                {t.shop.clear}
              </button>
              <button className="cx-btn cx-btn--solid cx-btn--block" onClick={() => setDrawer(false)}>
                {t.shop.showResults} ({state.total})
              </button>
            </div>
          </aside>
        </>
      ) : null}
    </div>
  );
}
