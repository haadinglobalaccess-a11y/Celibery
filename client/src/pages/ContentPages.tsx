import { useParams } from 'react-router-dom';
import { ProductCard } from '../components/ProductCard';
import { Crumbs, ErrorState, NotFound, Spinner } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { L, formatDate } from '../lib/format';
import { cloudinarySrcSet, responsiveImg } from '../lib/media';
import { useApi } from '../lib/hooks';
import { Markdown, markdownToText } from '../lib/markdown';
import { useSeo } from '../lib/useSeo';
import { seoCopy } from '../lib/seoCopy';
import type { Campaign, Localized } from '../lib/types';

export function PolicyPage() {
  const { slug } = useParams();
  const { t, lang, p } = useI18n();
  const { data, error, loading, reload } = useApi<{ slug: string; title: Localized; body: Localized; status: string; updatedAt?: string }>(`/api/pages/${slug}`);
  const title = L(data?.title, lang);
  const body = L(data?.body, lang);
  // Meta description: the page's opening paragraph (each policy starts with a one-line summary).
  const description = markdownToText(body.split(/\n\s*\n/)[0] ?? '').slice(0, 160);
  useSeo(title, description || undefined, {
    jsonLd: data
      ? {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: title,
          ...(description ? { description } : {}),
          inLanguage: lang === 'ar' ? 'ar-SA' : 'en-SA',
          ...(data.updatedAt ? { dateModified: data.updatedAt } : {}),
          isPartOf: { '@type': 'WebSite', name: 'CELIBERY', url: typeof window !== 'undefined' ? `${window.location.origin}/${lang}` : undefined },
        }
      : null,
    // A policy not yet approved is shown to customers but kept out of search until it is.
    noindex: error?.status === 404 || (Boolean(data) && data?.status !== 'approved'),
  });
  if (error?.status === 404) return <NotFound />;
  if (error) return <ErrorState onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  return (
    <article className="container cx-content" style={{ paddingBottom: 64 }}>
      <div className="page-head">
        <Crumbs items={[{ label: t.common.home, to: p('/') }, { label: L(data.title, lang) }]} />
        <h1>{title}</h1>
        {data.updatedAt ? (
          <p className="muted" style={{ fontSize: 13 }}>
            {lang === 'ar' ? 'آخر تحديث: ' : 'Last updated: '}
            {formatDate(data.updatedAt, lang)}
          </p>
        ) : null}
      </div>
      {/* rich: internal links between policies and numbered steps (safe renderer: same-site and https links only). */}
      <Markdown source={body} rich />
    </article>
  );
}

/** Saudi seasonal campaign landing page (Ramadan, Eid, National Day, Umrah & travel…). */
export function CampaignPage() {
  const { slug } = useParams();
  const { t, lang, p } = useI18n();
  const { data, error, loading, reload } = useApi<Campaign>(`/api/campaigns/${slug}`);
  useSeo(L(data?.title, lang), L(data?.description, lang) || (data ? seoCopy.collectionDescription(lang, L(data.title, lang), data.products?.length) : undefined), {
    image: data?.heroImageUrl || data?.products?.[0]?.images?.[0]?.url,
    noindex: error?.status === 404,
  });
  if (error?.status === 404) return <NotFound />;
  if (error) return <ErrorState onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  return (
    <div className="container" style={{ paddingBottom: 64 }}>
      <Crumbs items={[{ label: t.common.home, to: p('/') }, { label: L(data.title, lang) }]} />
      {/* The campaign artwork is shown complete beside the copy — as a cropped background (cover) only a
          thin strip of it was visible in this wide banner. */}
      <section className={`campaign-hero ${data.heroImageUrl ? 'campaign-hero--art' : ''}`} style={{ ['--campaign-accent' as string]: data.accentColor || undefined }}>
        <div className="campaign-hero__copy">
          <h1 style={{ fontSize: 'var(--fs-3xl)' }}>{L(data.title, lang)}</h1>
          {L(data.description, lang) ? <p style={{ maxWidth: 640 }}>{L(data.description, lang)}</p> : null}
          {data.discountCode ? (
            <p>
              <span className="badge badge--light" style={{ background: '#fff', color: '#111', fontSize: 14 }}>
                <span className="ltr">{data.discountCode}</span>
              </span>
            </p>
          ) : null}
        </div>
        {data.heroImageUrl ? (
          <picture className="campaign-hero__art">
            {data.heroMobileImageUrl ? <source media="(max-width: 639px)" srcSet={cloudinarySrcSet(data.heroMobileImageUrl, [480, 800, 1200]) || data.heroMobileImageUrl} sizes="100vw" /> : null}
            <img {...responsiveImg(data.heroImageUrl, '100vw', [800, 1200, 1600, 2000])} alt="" decoding="async" {...{ fetchpriority: 'high' }} />
          </picture>
        ) : null}
      </section>
      <div className="cx-grid cx-grid--4">
        {(data.products ?? []).map((pr, i) => (
          <ProductCard key={pr._id} product={pr} index={i} />
        ))}
      </div>
    </div>
  );
}
