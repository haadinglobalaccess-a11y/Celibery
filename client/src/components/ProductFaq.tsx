import { useI18n } from '../i18n/I18n';
import { productFaq } from '../lib/productFaq';
import type { ProductDetail } from '../lib/types';
import { useSettings } from '../state/settings';

/**
 * The questions buyers ask before they order (plane, phone fit, delivery, payment, warranty), answered
 * from the product's data and the store settings (lib/productFaq.ts). The server writes the same
 * answers into the page and its FAQPage data.
 */
export function ProductFaq({ product }: { product: ProductDetail }) {
  const { lang } = useI18n();
  const settings = useSettings();
  const faqs = product.dataSource === 'demo' ? [] : productFaq(product, settings, lang);
  if (!faqs.length) return null;
  return (
    <section className="cx-pdp__section" aria-labelledby="cx-faq-title" data-testid="product-faq">
      <div className="container cx-catguide__faq">
        <h2 id="cx-faq-title" className="cx-display">
          {lang === 'ar' ? 'الأسئلة الشائعة' : 'Frequently asked questions'}
        </h2>
        {faqs.map((f, i) => (
          <details key={f.q} open={i === 0}>
            <summary>{f.q}</summary>
            <p>{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
