import type { Localized } from '../lib/types';
import { TITLE_SUFFIX } from '../lib/seoCopy';
import { LocInput } from './kit';

type Lang = 'ar' | 'en';

/**
 * SEO title / meta description overrides with a search-result preview per language.
 *
 * Empty fields keep the automatic text (lib/seoCopy.ts, the same formulas the storefront and the
 * crawler pages use), which the preview shows, so staff see exactly what search engines receive.
 * Saved overrides are never rewritten by later product or category edits.
 */
export function SeoFields({
  title,
  description,
  onChange,
  auto,
  path,
}: {
  title: Localized | undefined;
  description: Localized | undefined;
  onChange: (next: { title: Localized; description: Localized }) => void;
  /** The automatic title (without the " | CELIBERY" suffix) and description per language. */
  auto: { title: Localized; description: Localized };
  /** Storefront path per language, e.g. (l) => `/${l}/p/slug`. */
  path: (lang: Lang) => string;
}) {
  const t = title ?? { ar: '', en: '' };
  const d = description ?? { ar: '', en: '' };
  return (
    <>
      <LocInput label="SEO title" value={t} onChange={(v) => onChange({ title: v, description: d })} hint={`Leave empty for the automatic title. " | CELIBERY" is added. Aim for about ${60 - TITLE_SUFFIX.length} characters.`} />
      <LocInput label="Meta description" value={d} textarea onChange={(v) => onChange({ title: t, description: v })} hint="Leave empty for the automatic description. Aim for 120–160 characters. Only true facts." />
      <div className="field span-2">
        <span className="label">Search result preview</span>
        <div className="loc-pair">
          {(['ar', 'en'] as const).map((l) => {
            const shownTitle = `${(t[l] || '').trim() || auto.title[l] || ''}${TITLE_SUFFIX}`;
            const shownDesc = (d[l] || '').trim() || auto.description[l] || '';
            return (
              <div key={l} dir={l === 'ar' ? 'rtl' : 'ltr'} lang={l} style={{ border: '1px solid var(--line, #e5e7eb)', borderRadius: 8, padding: 12 }} data-testid={`seo-preview-${l}`}>
                <div className="muted" style={{ fontSize: 12, direction: 'ltr', textAlign: l === 'ar' ? 'right' : 'left' }}>
                  {typeof window !== 'undefined' ? window.location.host : ''}
                  {path(l)}
                </div>
                <div style={{ color: '#1a0dab', fontSize: 17, lineHeight: 1.3, margin: '4px 0' }}>{shownTitle}</div>
                <div style={{ fontSize: 13, lineHeight: 1.45 }}>{shownDesc || <span className="muted">(no description yet)</span>}</div>
                <div className="hint" style={{ marginTop: 6 }}>
                  <span style={{ color: shownTitle.length > 65 ? '#b45309' : undefined }}>Title {shownTitle.length}</span>
                  {' · '}
                  <span style={{ color: shownDesc.length > 160 || (shownDesc.length > 0 && shownDesc.length < 70) ? '#b45309' : undefined }}>Description {shownDesc.length}</span>
                  {(t[l] || '').trim() ? ' · custom' : ' · automatic'}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
