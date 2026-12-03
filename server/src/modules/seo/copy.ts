/**
 * SEO titles and meta descriptions: one set of formulas for the whole storefront.
 *
 * Crawlers get the server render (server/src/modules/seo/prerender.ts) and, after Google runs the
 * JavaScript, the app's own head tags (client/src/lib/useSeo.ts). Both must say the same thing, so
 * this file is kept byte-identical at client/src/lib/seoCopy.ts (a server test enforces that).
 * No imports: it must compile in both workspaces.
 *
 * Rules: say what the page sells and where (Saudi Arabia), lead with the product or category
 * name, keep titles near 60 characters and descriptions near 155, and state only facts the store
 * really has (price incl. VAT, stock). An admin-entered SEO title/description always wins.
 */

export type SeoLang = 'ar' | 'en';

/** Appended to every page title except the homepage (which already starts with the brand). */
export const TITLE_SUFFIX = ' | CELIBERY';

const normal = (s: string) =>
  String(s ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[*_#>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Shortens text at a word boundary for a meta description. */
export function clipText(s: string, n = 158): string {
  const t = normal(s);
  return t.length <= n ? t : `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…`;
}

/** Price in halalas as shown in search snippets. */
export const sarText = (halalas: number, lang: SeoLang) => (lang === 'ar' ? `${(halalas / 100).toFixed(2)} ر.س` : `SAR ${(halalas / 100).toFixed(2)}`);

const sentence = (s: string) => (/[.!?؟…]$/.test(s) ? s : `${s}.`);
const list = (names: string[], lang: SeoLang) => names.filter(Boolean).join(lang === 'ar' ? '، ' : ', ');

export const seoCopy = {
  homeTitle: (lang: SeoLang) => (lang === 'ar' ? 'سيليبري السعودية – شواحن وباور بانك وكابلات وسماعات' : 'CELIBERY Saudi Arabia – Chargers, Power Banks, Cables & Audio'),

  homeDescription: (lang: SeoLang) =>
    lang === 'ar'
      ? 'متجر سيليبري الرسمي في السعودية: شواحن سريعة وباور بانك وكابلات وسماعات وإكسسوارات السيارة. الأسعار بالريال شاملة ضريبة القيمة المضافة مع دفع آمن.'
      : 'The official CELIBERY store in Saudi Arabia: fast chargers, power banks, cables, headphones and car accessories. Prices in SAR including VAT, secure checkout.',

  shopTitle: (lang: SeoLang) => (lang === 'ar' ? 'كل المنتجات – شواحن وباور بانك وكابلات وسماعات' : 'All Products – Chargers, Power Banks, Cables & Audio'),

  shopDescription: (lang: SeoLang, categoryNames: string[] = []) => {
    const cats = list(categoryNames, lang);
    return clipText(
      lang === 'ar'
        ? `تسوق سيليبري في السعودية${cats ? `: ${cats}` : ''}. الأسعار بالريال شاملة الضريبة.`
        : `Shop CELIBERY in Saudi Arabia${cats ? `: ${cats}` : ''}. Prices in SAR including VAT.`,
    );
  },

  categoryTitle: (lang: SeoLang, name: string) => (lang === 'ar' ? `${name} في السعودية – تسوق أونلاين` : `${name} in Saudi Arabia – Shop Online`),

  categoryDescription: (lang: SeoLang, name: string, count?: number) =>
    clipText(
      lang === 'ar'
        ? `تسوق ${name} من سيليبري في السعودية${count ? ` – ${count} منتج` : ''} بمواصفات كاملة. الأسعار بالريال شاملة ضريبة القيمة المضافة.`
        : `Shop CELIBERY ${name.toLowerCase()} in Saudi Arabia${count ? ` – ${count} product${count === 1 ? '' : 's'}` : ''} with full specifications. Prices in SAR including VAT.`,
    ),

  /** Short names get the buying intent ("price in Saudi Arabia"); long names stand alone. */
  productTitle: (lang: SeoLang, name: string) => {
    const n = normal(name);
    if (n.length > 32) return n;
    return lang === 'ar' ? `${n} – السعر في السعودية` : `${n} – Price in Saudi Arabia`;
  },

  /** The product's own words first, then price and stock when they still fit. */
  productDescription: (lang: SeoLang, p: { name: string; text?: string | null; price: number; inStock: boolean }) => {
    const price = sarText(p.price, lang);
    const tail = lang === 'ar' ? `السعر ${price} شامل الضريبة${p.inStock ? ' – متوفر' : ''}.` : `${price} including VAT${p.inStock ? ' – in stock' : ''}.`;
    const text = normal(p.text ?? '');
    if (!text) {
      return clipText(
        lang === 'ar'
          ? `اشترِ ${normal(p.name)} من سيليبري في السعودية. ${tail}`
          : `Buy the ${normal(p.name)} from CELIBERY in Saudi Arabia. ${tail}`,
      );
    }
    const own = sentence(text);
    return own.length + tail.length + 1 <= 158 ? `${own} ${tail}` : clipText(text);
  },

  collectionDescription: (lang: SeoLang, title: string, count?: number) =>
    clipText(
      lang === 'ar'
        ? `${title} من سيليبري في السعودية${count ? ` – ${count} منتج` : ''}. الأسعار بالريال شاملة الضريبة.`
        : `${title} from CELIBERY in Saudi Arabia${count ? ` – ${count} product${count === 1 ? '' : 's'}` : ''}. Prices in SAR including VAT.`,
    ),
};
