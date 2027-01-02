import { useEffect, useState } from 'react';
import { ErrorState } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { useCached } from '../lib/hooks';
import { L } from '../lib/format';
import { absoluteUrl, useSeo } from '../lib/useSeo';
import { seoCopy } from '../lib/seoCopy';
import { useSettings } from '../state/settings';
import type { HomeData } from '../lib/types';
import { BrandStory, CampaignGallery, CategoryRange, CategoryUniverse, ClosingCampaign, Ecosystem, ExploreCollection, FlagshipCampaigns, LifestyleScenes, WhyCelibery } from '../storefront/HomeSections';
import { TheatreStage } from '../storefront/motion';
import { HomeFaq } from '../storefront/Faq';
import { HomeVideos } from '../storefront/HomeVideos';
import { TrustStrip } from '../storefront/TrustStrip';
import { Ambient, CinematicHero } from '../three-d';

function HomeSkeleton() {
  return (
    <>
      {/* Same frame as the real Hero (campaign-hero-slider): the transparent header overlays it from the
          first paint and the page does not jump up when the Hero replaces it (measured CLS 0.08 on phones). */}
      <section className="cine dark campaign-hero-slider" aria-busy="true">
        <Ambient />
        <div className="container cine__inner">
          <div className="cine__copy">
            <div className="skeleton skeleton--dark" style={{ height: 14, width: 220 }} />
            <div className="skeleton skeleton--dark" style={{ height: 64, width: '90%', marginTop: 24 }} />
            <div className="skeleton skeleton--dark" style={{ height: 64, width: '70%', marginTop: 12 }} />
            <div className="skeleton skeleton--dark" style={{ height: 48, width: 300, marginTop: 32, borderRadius: 999 }} />
          </div>
        </div>
      </section>
      <div className="container cx-section">
        <div className="cx-rail__track" aria-hidden="true">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="cx-rail__item">
              <div className="skeleton" style={{ aspectRatio: '4 / 5', borderRadius: 24 }} />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/**
 * True once the first screen (Hero) has been painted and the browser is idle, or at once when the URL
 * targets a section (#story) so the browser can scroll to it. Measured 29 Nov 2026 on a slow phone
 * profile: rendering every section in the first commit delayed the Hero's first paint by the time it
 * took React to build and lay out ~1,100 elements below the fold.
 */
function useAfterFirstPaint(heroShown: boolean) {
  const [ready, setReady] = useState(() => typeof window === 'undefined' || Boolean(window.location.hash));
  useEffect(() => {
    // Counted from the Hero's own paint (not the loading skeleton's).
    if (ready || !heroShown) return;
    let idleId = 0;
    let timer = 0;
    const win = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    // Two frames: the Hero commit is painted before the rest is scheduled.
    const raf = requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        if (win.requestIdleCallback) idleId = win.requestIdleCallback(() => setReady(true), { timeout: 300 });
        else setReady(true);
      }, 0);
    });
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      if (idleId && win.cancelIdleCallback) win.cancelIdleCallback(idleId);
    };
  }, [ready, heroShown]);
  return ready;
}

/** Short and share links only redirect, so they do not identify a profile. Same rule as the server's organizationLd (seo/prerender.ts). */
const isProfileUrl = (v: unknown): v is string =>
  typeof v === 'string' && /^https?:\/\//.test(v) && !/^https?:\/\/(vm|vt)\.tiktok\.com|^https?:\/\/([a-z]+\.)*tiktok\.com\/t\/|^https?:\/\/([a-z]+\.)*facebook\.com\/share|^https?:\/\/(fb\.me|t\.co|youtu\.be|bit\.ly)\//i.test(v);

/**
 * Homepage — the approved cinematic Hero (unchanged, Admin-controlled) followed by the CELIBERY
 * editorial campaign architecture. Every section reads /api/home; nothing is hard-coded.
 */
export default function Home() {
  const { lang } = useI18n();
  // Repeat visits render at once from the device snapshot; the fresh payload follows.
  const { data, error } = useCached<HomeData>('/api/home', { snapshot: 'home' });
  const belowFoldReady = useAfterFirstPaint(Boolean(data));
  const settings = useSettings();
  const b = settings?.business;
  const logo = absoluteUrl(settings?.brand?.logoUrl);
  const sameAs = Object.values(b?.social ?? {}).filter(isProfileUrl);
  // Organization data comes only from Admin → Settings; empty fields are left out, never invented.
  const orgLd = settings
    ? {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: L(b?.name, lang) || 'CELIBERY International',
        ...(L(b?.legalName, lang) ? { legalName: L(b?.legalName, lang) } : {}),
        url: `${window.location.origin}/${lang}`,
        ...(logo ? { logo } : {}),
        ...(sameAs.length ? { sameAs } : {}),
        ...(b?.email || b?.phone
          ? { contactPoint: { '@type': 'ContactPoint', contactType: 'customer service', areaServed: 'SA', ...(b.email ? { email: b.email } : {}), ...(b.phone ? { telephone: b.phone } : {}) } }
          : {}),
      }
    : null;
  // Admin → Settings → SEO overrides the default homepage title / description.
  const sc = settings?.commerce;
  const homePerks = { freeDelivery: sc?.shippingAvailable !== false && sc?.freeDelivery, cod: settings?.payments?.cod, warrantyMonths: sc?.warrantyEnabled ? sc.warrantyMonths : 0 };
  useSeo(L(settings?.seo?.title, lang) || seoCopy.homeTitle(lang), L(settings?.seo?.description, lang) || seoCopy.homeDescription(lang, homePerks), {
    image: settings?.brand?.logoUrl,
    jsonLd: orgLd,
    fullTitle: true,
  });

  if (error) return <ErrorState onRetry={() => window.location.reload()} />;
  if (!data) return <HomeSkeleton />;

  return (
    <div className="cx-home">
      {data.hero.enabled !== false ? <CinematicHero data={data} /> : null}
      <TrustStrip />

      {/* The motion theatre is scoped below the Hero, so the protected Hero DOM is never observed.
          It mounts once the Hero has painted (useAfterFirstPaint); until then a screen-high spacer keeps
          the footer below the fold, so nothing on screen moves. */}
      {!belowFoldReady ? <div className="cx-stage-pending" style={{ minHeight: '100vh' }} aria-hidden="true" /> : (
      <TheatreStage className="cx-stage">
      {/* 01 */}
      <CategoryUniverse data={data} />
      <ExploreCollection data={data} />
      {/* 02 */}
      <FlagshipCampaigns data={data} />
      <CampaignGallery data={data} />
      {/* 03 */}
      {/* 04 */}
      <CategoryRange data={data} />
      {/* 05 */}
      <Ecosystem data={data} />
      {/* Video showcase (Admin → Website → Homepage videos) — not rendered when no video is published */}
      <HomeVideos />
      {/* Lifestyle scenes (Admin → Website content) — hidden when no scene is active */}
      <LifestyleScenes data={data} />
      {/* 06 */}
      <WhyCelibery />
      {/* 07 */}
      <BrandStory data={data} />
      {/* FAQ preview (Admin → Website → FAQ management) — before the newsletter, hidden when empty */}
      <HomeFaq faq={data.faq} />
      {/* 08 */}
      <ClosingCampaign data={data} />
      </TheatreStage>
      )}
    </div>
  );
}
