import { lazy, Suspense, useState } from 'react';
import { useI18n } from '../i18n/I18n';
import { useSettings } from '../state/settings';

/**
 * Storefront Customer Support launcher. Only the button is in the main bundle; the chat panel
 * (and its styles) is a separate chunk, fetched on hover/focus and opened on click.
 */
const loadChat = () => import('../support/SupportChat');
const SupportChat = lazy(loadChat);

export function SupportLauncher({ raised = false }: { raised?: boolean }) {
  const s = useSettings();
  const { lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const cfg = s?.supportChat;
  if (!cfg?.enabled) return null;
  const label = lang === 'ar' ? 'المساعد الذكي — خدمة العملاء' : 'AI customer support';
  return (
    <>
      <button
        type="button"
        className={`sc-fab ${raised ? 'sc-fab--raised' : ''} ${s?.business?.whatsappNumber ? 'sc-fab--stacked' : ''}`}
        aria-label={label}
        aria-expanded={open}
        title={label}
        onPointerEnter={() => void loadChat()}
        onFocus={() => void loadChat()}
        onClick={() => {
          setMounted(true);
          setOpen((v) => !v);
        }}
        hidden={open}
      >
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
          <path d="M8.5 11h.01M12 11h.01M15.5 11h.01" strokeWidth="2.6" />
        </svg>
      </button>
      {mounted ? (
        <Suspense fallback={null}>
          <SupportChat open={open} onClose={() => setOpen(false)} config={cfg} />
        </Suspense>
      ) : null}
    </>
  );
}
