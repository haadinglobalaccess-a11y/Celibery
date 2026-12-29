import { useI18n } from '../i18n/I18n';
import { L } from '../lib/format';
import type { Category } from '../lib/types';
import { InlineText } from './RichText';

/**
 * A category's buying guide and questions, below its products (Admin → Categories). Guide paragraphs
 * may hold [label](link) links to products and guides. The server
 * render for crawlers shows the same text (seo/prerender.ts → categoryPage).
 */
export function CategoryGuide({ category }: { category?: Category }) {
  const { lang } = useI18n();
  const guide = L(category?.guide, lang).trim();
  const faqs = (category?.faqs ?? []).map((f) => ({ q: L(f.question, lang), a: L(f.answer, lang) })).filter((f) => f.q && f.a);
  if (!guide && !faqs.length) return null;
  const lines = guide.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  return (
    <section className="container cx-catguide" data-testid="category-guide">
      {lines.length ? (
        <div className="cx-catguide__text">
          {lines.map((x, i) => (x.startsWith('### ') ? <h3 key={i}>{x.slice(4)}</h3> : x.startsWith('## ') ? <h2 key={i}>{x.slice(3)}</h2> : <p key={i}><InlineText text={x} /></p>))}
        </div>
      ) : null}
      {faqs.length ? (
        <div className="cx-catguide__faq">
          <h2>{lang === 'ar' ? 'الأسئلة الشائعة' : 'Frequently asked questions'}</h2>
          {faqs.map((f, i) => (
            <details key={i}>
              <summary>{f.q}</summary>
              {f.a.split(/\r?\n/).filter((x) => x.trim()).map((x, j) => <p key={j}>{x}</p>)}
            </details>
          ))}
        </div>
      ) : null}
    </section>
  );
}
