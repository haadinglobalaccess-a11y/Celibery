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

/** Real facts about a category's active products (from the storefront filter facets). */
export type CategoryFacts = { minPrice?: number | null; capacities?: number[]; powers?: number[]; connectors?: string[] };

/** The storefront's filter facets (GET /api/categories/:slug) as category facts. */
export function categoryFacts(f: {
  price?: { min?: number } | null;
  capacity?: { value: number }[];
  power?: { value: number }[];
  connector?: { value: string }[];
} | null | undefined): CategoryFacts {
  return {
    minPrice: f?.price?.min ?? null,
    capacities: (f?.capacity ?? []).map((x) => x.value),
    powers: (f?.power ?? []).map((x) => x.value),
    connectors: (f?.connector ?? []).map((x) => x.value),
  };
}

const CONNECTOR_NAMES: Record<string, Record<SeoLang, string>> = {
  'usb-c': { ar: 'USB-C', en: 'USB-C' },
  lightning: { ar: 'لايتنينج', en: 'Lightning' },
  magsafe: { ar: 'MagSafe', en: 'MagSafe' },
  wireless: { ar: 'شحن لاسلكي', en: 'wireless charging' },
  bluetooth: { ar: 'بلوتوث', en: 'Bluetooth' },
  'car-12v': { ar: 'منفذ السيارة 12V', en: 'car 12V socket' },
};

/** Search wording per seeded category (titles stay near 60 characters with the suffix). */
const CATEGORY_KEYWORDS: Record<string, { title: Record<SeoLang, string>; noun: Record<SeoLang, string> }> = {
  headphones: {
    title: { ar: 'سماعات في السعودية – سماعات رأس وأذن', en: 'Headphones & Earphones in Saudi Arabia' },
    noun: { ar: 'السماعات', en: 'headphones and earphones' },
  },
  'power-banks': {
    title: { ar: 'باور بانك وشواحن متنقلة في السعودية', en: 'Power Banks & Portable Chargers in Saudi Arabia' },
    noun: { ar: 'باور بانك (شواحن متنقلة)', en: 'power banks (portable chargers)' },
  },
  'car-essentials': {
    title: { ar: 'اكسسوارات ومستلزمات السيارة في السعودية', en: 'Car Accessories & Car Chargers in Saudi Arabia' },
    noun: { ar: 'مستلزمات السيارة', en: 'car accessories' },
  },
  cables: {
    title: { ar: 'كابلات شحن في السعودية – USB-C ولايتنينج', en: 'Charging Cables in Saudi Arabia – USB-C & More' },
    noun: { ar: 'كابلات الشحن', en: 'charging cables' },
  },
  'charging-adapters': {
    title: { ar: 'رؤوس شحن وشواحن جدارية في السعودية', en: 'Charging Adapters & Wall Chargers in Saudi Arabia' },
    noun: { ar: 'رؤوس الشحن (شواحن جدارية)', en: 'charging adapters (wall chargers)' },
  },
  'tech-essentials': {
    title: { ar: 'اكسسوارات تقنية في السعودية', en: 'Tech Accessories in Saudi Arabia – Shop Online' },
    noun: { ar: 'الأساسيات التقنية', en: 'tech accessories' },
  },
};

export const seoCopy = {
  homeTitle: (lang: SeoLang) => (lang === 'ar' ? 'سيليبري السعودية – شواحن وباور بانك وكابلات وسماعات' : 'CELIBERY Saudi Arabia – Chargers, Power Banks, Cables & Audio'),

  /** The store's own promises (free delivery, cash on delivery, warranty) from Admin → Settings, when they are on: they are what makes a shopper in Saudi Arabia click. */
  homeDescription: (lang: SeoLang, perks: { freeDelivery?: boolean; cod?: boolean; warrantyMonths?: number } = {}) => {
    const ar = lang === 'ar';
    const lead = ar
      ? 'متجر سيليبري في السعودية: شواحن سريعة وباور بانك وكابلات وسماعات وإكسسوارات السيارة.'
      : 'CELIBERY in Saudi Arabia: fast chargers, power banks, cables, headphones and car accessories.';
    const years = perks.warrantyMonths && perks.warrantyMonths % 12 === 0 ? perks.warrantyMonths / 12 : 0;
    const list = [
      perks.freeDelivery ? (ar ? 'توصيل مجاني لكل المدن' : 'Free delivery to every city') : '',
      perks.cod ? (ar ? 'الدفع عند الاستلام' : 'cash on delivery') : '',
      years ? (ar ? (years === 2 ? 'ضمان سنتين' : `ضمان ${years} سنوات`) : `${years}-year warranty`) : '',
    ].filter(Boolean);
    if (!list.length) return ar ? `${lead} الأسعار بالريال شاملة ضريبة القيمة المضافة.` : `${lead} Prices in SAR including VAT.`;
    return `${lead} ${list.join(ar ? '، ' : ', ')}.`;
  },

  shopTitle: (lang: SeoLang) => (lang === 'ar' ? 'كل المنتجات – شواحن وباور بانك وكابلات وسماعات' : 'All Products – Chargers, Power Banks, Cables & Audio'),

  shopDescription: (lang: SeoLang, categoryNames: string[] = []) => {
    const cats = list(categoryNames, lang);
    return clipText(
      lang === 'ar'
        ? `تسوق سيليبري في السعودية${cats ? `: ${cats}` : ''}. الأسعار بالريال شاملة الضريبة.`
        : `Shop CELIBERY in Saudi Arabia${cats ? `: ${cats}` : ''}. Prices in SAR including VAT.`,
    );
  },

  /** Seeded categories use the words Saudi shoppers search for (docs/seo/SAUDI-KEYWORD-MAPPING.md). */
  categoryTitle: (lang: SeoLang, name: string, slug?: string) => {
    const k = slug ? CATEGORY_KEYWORDS[slug] : undefined;
    if (k) return k.title[lang];
    return lang === 'ar' ? `${name} في السعودية – تسوق أونلاين` : `${name} in Saudi Arabia – Shop Online`;
  },

  /**
   * Built from the category's real products (the storefront's filter facets): capacity range,
   * highest wattage, connectors and the lowest price. Facts that are missing are left out.
   */
  categoryDescription: (lang: SeoLang, name: string, facts: CategoryFacts = {}, slug?: string) => {
    const k = slug ? CATEGORY_KEYWORDS[slug] : undefined;
    const noun = k ? k.noun[lang] : lang === 'ar' ? name : name.toLowerCase();
    const caps = (facts.capacities ?? []).filter((n) => n > 0).sort((a, b) => a - b);
    const watts = (facts.powers ?? []).filter((n) => n > 0);
    const conns = (facts.connectors ?? []).filter((c) => CONNECTOR_NAMES[c]).slice(0, 3);
    const parts: string[] = [];
    if (caps.length) {
      const lo = caps[0].toLocaleString('en-US');
      const hi = caps[caps.length - 1].toLocaleString('en-US');
      parts.push(caps.length > 1 && lo !== hi ? (lang === 'ar' ? `من ${lo} إلى ${hi} مللي أمبير` : `${lo} to ${hi}mAh`) : lang === 'ar' ? `${lo} مللي أمبير` : `${lo}mAh`);
    }
    if (watts.length) parts.push(lang === 'ar' ? `حتى ${Math.max(...watts)} واط` : `up to ${Math.max(...watts)}W`);
    if (conns.length) parts.push(conns.map((c) => CONNECTOR_NAMES[c][lang]).join(lang === 'ar' ? ' و' : ' and '));
    const spec = parts.join(lang === 'ar' ? '، ' : ', ');
    const from = facts.minPrice ? (lang === 'ar' ? ` الأسعار تبدأ من ${sarText(facts.minPrice, lang)} شاملة الضريبة.` : ` From ${sarText(facts.minPrice, lang)} including VAT.`) : lang === 'ar' ? ' الأسعار بالريال شاملة الضريبة.' : ' Prices in SAR including VAT.';
    return clipText(
      lang === 'ar'
        ? `تسوق ${noun} من سيليبري في السعودية${spec ? `: ${spec}` : ''}.${from}`
        : `Shop CELIBERY ${noun} in Saudi Arabia${spec ? `: ${spec}` : ''}.${from}`,
    );
  },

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
