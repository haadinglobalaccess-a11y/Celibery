import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App, { preloadPage } from './App';
import { installErrorReporting } from './lib/errorReporting';
import { cachedGet } from './lib/hooks';
import { installPrefetch } from './lib/prefetch';
import { AuthProvider } from './state/auth';
import { CartProvider } from './state/cart';
import { initCurrency } from './state/currency';
import { SettingsProvider } from './state/settings';
import { ToastProvider } from './state/toast';
import { WishlistProvider } from './state/wishlist';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/store.css';
import './styles/motion.css';
import './styles/premium.css';
import './styles/immersive.css';
import './styles/luxuryMotion.css';
import './styles/signature.css';
import './styles/celibery.css';
import './styles/commerce.css';
import './styles/structure.css';
import './styles/ugreen.css';
import './styles/mobile.css';
import './styles/perf.css';
import './styles/theme.css';
import './styles/ssr.css';

// Start the first page's data requests now, in parallel with React's first render, instead of from
// the components' effects after it (the requests are shared through cachedGet, never sent twice).
if (!window.location.pathname.startsWith('/admin')) {
  void cachedGet('/api/settings/public').catch(() => undefined);
  if (/^\/(?:ar|en)?\/?$/.test(window.location.pathname)) {
    void cachedGet('/api/home').catch(() => undefined);
    void cachedGet('/api/home/videos').catch(() => undefined);
  }
}

// Pages open from data requested ahead of time: on link touch/hover/focus, and the shop and category
// listings once the first page has loaded (lib/prefetch.ts; public catalogue data only).
installPrefetch();

// Error tracking (no-op unless VITE_SENTRY_DSN was set at build time).
installErrorReporting();

// Brand fonts load without blocking first paint (index.html marks the stylesheet media="print").
document.querySelector('link[data-brand-fonts]')?.setAttribute('media', 'all');

// Display currency: rates load in the background (never blocks the first paint). The
// admin dashboard always works in SAR and does not need it.
if (!window.location.pathname.startsWith('/admin')) initCurrency();

/**
 * Every public page arrives as real HTML (server/src/modules/seo/prerender.ts) with its data inside, and
 * React takes over from it. The only thing that can be missing is the page's own chunk (blog, FAQ,
 * policies): it is fetched first, for at most 2.5 s, so visitors never see text → spinner → text.
 */
const root = document.getElementById('root')!;
// The first screen is already visible: no entrance animations over it (styles/ssr.css).
if (root.childElementCount) {
  document.documentElement.classList.add('from-ssr');
  setTimeout(() => {
    // Elements already on screen keep "no entrance": without this, dropping the class would start their
    // entrance now and the whole page would flash. Later slides and pages are new elements and animate.
    document.querySelectorAll<HTMLElement>('.page, .campaign-copy > *, .campaign-slide[data-active="true"] img').forEach((el) => (el.style.animation = 'none'));
    document.documentElement.classList.remove('from-ssr');
  }, 4000);
}
const start = () =>
  createRoot(root).render(
    <StrictMode>
      <BrowserRouter>
        <SettingsProvider>
          <AuthProvider>
            <CartProvider>
              <WishlistProvider>
                <ToastProvider>
                  <App />
                </ToastProvider>
              </WishlistProvider>
            </CartProvider>
          </AuthProvider>
        </SettingsProvider>
      </BrowserRouter>
    </StrictMode>,
  );

const pageChunk = root.childElementCount ? preloadPage(window.location.pathname) : null;
/**
 * Lets the browser draw the HTML page, with its main photo when that has already arrived, before React's
 * first render. When stylesheet and script came together, the render ran first and the ready page stayed
 * blank until it was done (28 Dec 2026, slow phone: 3.2 s to the first content instead of 0.8 s).
 * Never waits longer than 300 ms; the timer also covers background tabs, where frames do not run.
 */
const painted = () =>
  new Promise<void>((done) => {
    setTimeout(done, 300);
    const photo = root.querySelector<HTMLImageElement>('img[fetchpriority="high"]');
    const ready = photo?.complete && photo.naturalWidth ? photo.decode().catch(() => undefined) : Promise.resolve();
    void ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0))));
  });
if (pageChunk) void Promise.all([painted(), Promise.race([pageChunk.catch(() => undefined), new Promise((done) => setTimeout(done, 2500))])]).then(start);
else if (root.childElementCount) void painted().then(start);
else start();
