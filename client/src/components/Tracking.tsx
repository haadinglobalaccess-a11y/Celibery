import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useI18n } from '../i18n/I18n';
import { CONSENT_EVENT, configureTracking, consentAnswer, isConfigured, pageView, setConsent } from '../lib/tracking';
import { useSettings } from '../state/settings';

/** Page views, and the cookie question. Renders nothing while no measurement ID is saved (lib/tracking.ts). */
export function Tracking() {
  const { lang, p } = useI18n();
  const cfg = useSettings()?.tracking;
  const { pathname } = useLocation();
  const on = isConfigured(cfg);
  const [open, setOpen] = useState(false);
  configureTracking(cfg);

  useEffect(() => {
    if (on && cfg?.askConsent !== false && consentAnswer() === null) setOpen(true);
    const show = () => setOpen(true);
    window.addEventListener(CONSENT_EVENT, show);
    return () => window.removeEventListener(CONSENT_EVENT, show);
  }, [on, cfg]);

  useEffect(() => {
    if (!on) return;
    // After the page has set its own title.
    const id = setTimeout(pageView, 500);
    return () => clearTimeout(id);
  }, [on, pathname]);

  if (!on || !open) return null;
  const ar = lang === 'ar';
  const answer = (yes: boolean) => {
    setOpen(false);
    setConsent(yes);
  };
  return (
    <div className="consent" role="region" aria-label={ar ? 'ملفات تعريف الارتباط' : 'Cookies'} data-testid="consent">
      <p>
        {ar ? 'هل تسمح لنا بقياس الزيارات ونتائج إعلاناتنا بملفات تعريف الارتباط؟ المتجر يعمل بالكامل في الحالتين. ' : 'May we use cookies to measure visits and how our ads perform? The store works fully either way. '}
        <Link to={p('/page/privacy')}>{ar ? 'سياسة الخصوصية' : 'Privacy policy'}</Link>
      </p>
      <div className="consent__actions">
        <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => answer(false)}>
          {ar ? 'لا، شكرًا' : 'No, thanks'}
        </button>
        <button type="button" className="cx-btn cx-btn--solid cx-btn--sm" onClick={() => answer(true)}>
          {ar ? 'موافق' : 'Accept'}
        </button>
      </div>
    </div>
  );
}
