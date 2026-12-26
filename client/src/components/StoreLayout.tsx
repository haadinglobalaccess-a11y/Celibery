import { Suspense, useEffect } from 'react';
import { Navigate, Outlet, useLocation, useParams } from 'react-router-dom';
import { I18nProvider, useI18n } from '../i18n/I18n';
import { useCached } from '../lib/hooks';
import { useLuxuryHeadings } from '../lib/motion';
import type { HomeData } from '../lib/types';
import { Footer, WhatsAppFab } from './Footer';
import { Header } from './Header';
import { SupportLauncher } from './SupportLauncher';
import { Tracking } from './Tracking';
import { Spinner } from './ui';

function Shell() {
  useLuxuryHeadings();
  const { t } = useI18n();
  const { pathname } = useLocation();
  // Same device snapshot as the homepage: the sample-data notice is in place from the first paint
  // instead of pushing the page down when /api/home returns.
  const { data: home } = useCached<HomeData>('/api/home', { snapshot: 'home' });
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);
  const hasSample = home?.featured.some((p) => p.dataSource === 'demo') || home?.categoryProducts.some((c) => c.items.some((p) => p.dataSource === 'demo'));
  const isProduct = /\/p\//.test(pathname);
  return (
    <>
      <a className="skip-link" href="#main">
        {t.skipToContent}
      </a>
      {hasSample ? <div className="sample-banner">{t.home.sampleNotice}</div> : null}
      <Header />
      <span key={`bar-${pathname}`} className="route-bar" aria-hidden="true" />
      <main id="main" className="storefront" tabIndex={-1}>
        {/* Keyed by path so each page plays the entrance transition */}
        <div key={pathname} className="page">
          {/* Secondary pages are lazy chunks: header and footer stay while one loads. */}
          <Suspense fallback={<Spinner />}>
            <Outlet />
          </Suspense>
        </div>
      </main>
      <Footer />
      <WhatsAppFab raised={isProduct} />
      <SupportLauncher raised={isProduct} />
      <Tracking />
    </>
  );
}

/** /:lang/* — validates the language segment and provides translations + direction. */
export function StoreLayout() {
  const { lang } = useParams();
  const { pathname, search } = useLocation();
  if (lang !== 'ar' && lang !== 'en') {
    return <Navigate to={`/ar${pathname}${search}`} replace />;
  }
  return (
    <I18nProvider lang={lang}>
      <Shell />
    </I18nProvider>
  );
}
