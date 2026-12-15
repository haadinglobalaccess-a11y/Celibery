import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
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

// Display currency: detection + rates load in the background (never blocks the first paint). The
// admin dashboard always works in SAR and does not need it.
if (!window.location.pathname.startsWith('/admin')) initCurrency();

createRoot(document.getElementById('root')!).render(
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
