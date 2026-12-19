import { Link } from 'react-router-dom';
import { useI18n } from '../i18n/I18n';
import { L } from '../lib/format';
import type { Guide } from '../lib/types';
import { Icon } from './Icon';

/** Buying guides that recommend the product(s) on this page. Same links as the crawler version (prerender.ts). */
export function GuideLinks({ guides }: { guides?: Guide[] }) {
  const { lang, p } = useI18n();
  if (!guides?.length) return null;
  const title = lang === 'ar' ? 'أدلة تساعدك على الاختيار' : 'Guides to help you choose';
  return (
    <section className="container cx-guides" aria-label={title}>
      <h2 className="cx-display">{title}</h2>
      <div className="cx-info__links">
        {guides.map((g) => (
          <Link className="cx-info__card" key={g.slug} to={p(`/blog/${g.slug}`)}>
            <span>
              <strong>{L(g.title, lang)}</strong>
              {L(g.excerpt, lang) ? <span className="cx-guides__text">{L(g.excerpt, lang)}</span> : null}
            </span>
            <Icon name="external" className="icon icon--inline icon--flip-rtl" />
          </Link>
        ))}
      </div>
    </section>
  );
}
