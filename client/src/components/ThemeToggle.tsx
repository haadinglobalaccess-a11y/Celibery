import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/I18n';

type Theme = 'light' | 'dark';
const key = 'celibery-theme';

function savedTheme(): Theme | null {
  try {
    const value = localStorage.getItem(key);
    return value === 'light' || value === 'dark' ? value : null;
  } catch { return null; }
}

/** Two buttons can be on the page (header, phone menu): they follow each other, and the last one to go resets the page. */
const CHANGED = 'celibery:theme';
let mounted = 0;

/** Light is the brand default (docs/BRAND-SYSTEM.md); dark only when the visitor chooses it. */
export function ThemeToggle() {
  const { lang } = useI18n();
  const [theme, setTheme] = useState<Theme>(() => savedTheme() ?? 'light');

  useEffect(() => {
    mounted++;
    const sync = () => setTheme(savedTheme() ?? 'light');
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) sync();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(CHANGED, sync);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(CHANGED, sync);
      if (--mounted === 0) delete document.documentElement.dataset.theme;
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const label = lang === 'ar'
    ? (theme === 'dark' ? 'تفعيل المظهر الفاتح' : 'تفعيل المظهر الداكن')
    : (theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');

  return (
    <button type="button" className="icon-btn theme-toggle" aria-label={label} title={label} aria-pressed={theme === 'dark'} data-testid="theme-toggle" onClick={() => {
      const next = theme === 'dark' ? 'light' : 'dark';
      setTheme(next);
      try {
        localStorage.setItem(key, next);
        window.dispatchEvent(new Event(CHANGED));
      } catch { /* Storage may be blocked. */ }
    }}>
      <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {theme === 'dark' ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></> : <path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z" />}
      </svg>
    </button>
  );
}
