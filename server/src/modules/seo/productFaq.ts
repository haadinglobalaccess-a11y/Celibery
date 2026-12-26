/**
 * Questions and answers for a product page, written from the store's own data: the product's
 * attributes and what Admin → Settings enforces (delivery, payment, warranty, returns). Nothing is
 * claimed that the data does not say; a fact that is missing leaves its question out.
 *
 * The app shows them (client) and the server writes them into the page and its FAQPage data
 * (seo/prerender.ts). Kept byte-identical at client/src/lib/productFaq.ts and
 * server/src/modules/seo/productFaq.ts (a server test enforces that). No imports.
 */
type Lang = 'ar' | 'en';
type Loc = { ar?: string | null; en?: string | null } | null | undefined;

export type FaqProduct = {
  name?: Loc;
  category?: unknown;
  isBundle?: boolean | null;
  attributes?: { capacityMah?: number | null; powerW?: number | null; connectors?: string[] | null } | null;
  warrantyMonths?: number | null;
};
export type FaqStore = {
  commerce?: {
    freeDelivery?: boolean | null;
    shippingAvailable?: boolean | null;
    deliveryDaysMin?: number | null;
    deliveryDaysMax?: number | null;
    returnsEnabled?: boolean | null;
    returnWindowDays?: number | null;
  } | null;
  payments?: { card?: boolean; applepay?: boolean; stcpay?: boolean; tabby?: boolean; cod?: boolean; sandbox?: boolean } | null;
} | null | undefined;
export type Qa = { q: string; a: string };

/** Watt-hours of a power bank (cells are rated at 3.7 V), the figure airlines go by. */
export const wattHours = (mah: number) => Math.round((mah * 3.7) / 1000);
export type FlightRule = 'cabin' | 'approval' | 'no';
/** IATA limits for spare batteries: up to 100 Wh in the cabin, 100-160 Wh with approval, more not at all. */
export const flightRule = (mah: number): FlightRule => {
  const wh = (mah * 3.7) / 1000;
  return wh <= 100 ? 'cabin' : wh <= 160 ? 'approval' : 'no';
};

const nf = (n: number) => n.toLocaleString('en-US');
const arDays = (n: number) => (n === 1 ? 'يوم واحد' : n === 2 ? 'يومين' : n <= 10 ? `${n} أيام` : `${n} يومًا`);
const enDays = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/** "2–3 working days" from Admin → Settings → Shipping; empty when not set. */
export function deliveryRange(c: { deliveryDaysMin?: number | null; deliveryDaysMax?: number | null } | null | undefined, lang: Lang): string {
  const max = Number(c?.deliveryDaysMax ?? 0);
  if (!(max > 0)) return '';
  const min = Math.min(Number(c?.deliveryDaysMin ?? 0) || max, max);
  if (min === max) return lang === 'ar' ? `${arDays(max)} عمل` : `${max} working day${max === 1 ? '' : 's'}`;
  return lang === 'ar' ? `${min}–${max} أيام عمل` : `${min}–${max} working days`;
}

/** The latest arrival day for an order placed now: working days, Fridays not counted, on the Saudi calendar. */
export function arrivalDate(days: number, now = new Date()): Date {
  const d = new Date(now.getTime() + 3 * 3600_000); // read with getUTC*: Riyadh is UTC+3 all year
  d.setUTCHours(9, 0, 0, 0);
  for (let left = days; left > 0; ) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 5) left--;
  }
  return d;
}

const categorySlug = (c: unknown) => (c && typeof c === 'object' ? String((c as { slug?: string }).slug ?? '') : '');

export function productFaq(p: FaqProduct, s: FaqStore, lang: Lang): Qa[] {
  const ar = lang === 'ar';
  const name = (p.name?.[lang] || p.name?.[ar ? 'en' : 'ar'] || '').trim();
  const cat = categorySlug(p.category);
  const a = p.attributes ?? {};
  const has = (c: string) => (a.connectors ?? []).includes(c);
  const out: Qa[] = [];

  const mah = Number(a.capacityMah ?? 0);
  if (!p.isBundle && cat === 'power-banks' && mah > 0) {
    const wh = wattHours(mah);
    const rule = flightRule(mah);
    out.push({
      q: ar ? `هل يُسمح بحمل ${name} في الطائرة؟` : `Can I take the ${name} on a plane?`,
      a:
        rule === 'cabin'
          ? ar
            ? `نعم، في حقيبة المقصورة فقط وليس في الأمتعة المشحونة. سعته ${nf(mah)} مللي أمبير، أي نحو ${wh} واط ساعة، وهي ضمن حد 100 واط ساعة المعتمد لدى شركات الطيران. راجع قواعد شركة الطيران قبل السفر.`
            : `Yes, in your cabin bag only, never in checked luggage. Its ${nf(mah)} mAh is about ${wh} Wh, within the 100 Wh limit airlines use. Check your airline's rules before you fly.`
          : rule === 'approval'
            ? ar
              ? `فقط بموافقة شركة الطيران. سعته ${nf(mah)} مللي أمبير، أي نحو ${wh} واط ساعة، وما بين 100 و160 واط ساعة يحتاج إلى موافقة مسبقة ويُحمل في المقصورة.`
              : `Only with your airline's approval. Its ${nf(mah)} mAh is about ${wh} Wh; between 100 and 160 Wh needs approval in advance and travels in the cabin.`
            : ar
              ? `لا. سعته ${nf(mah)} مللي أمبير، أي نحو ${wh} واط ساعة، وهي أعلى من حد 160 واط ساعة المسموح به للركاب. هو مناسب للسيارة والرحلات البرية والمنزل، وللسفر جوًا اختر سعة لا تتجاوز 27,000 مللي أمبير.`
              : `No. Its ${nf(mah)} mAh is about ${wh} Wh, above the 160 Wh limit for passengers. It suits the car, camping and home; for flights choose 27,000 mAh or less.`,
    });
  }

  if (!p.isBundle && ['power-banks', 'charging-adapters', 'car-essentials', 'cables'].includes(cat) && (has('lightning') || has('usb-c'))) {
    const watts = Number(a.powerW ?? 0);
    const power = watts > 0 && cat !== 'cables' ? (ar ? ` القدرة القصوى ${watts} واط، ويسحب الجوال ما يدعمه منها فقط.` : ` Maximum output is ${watts}W; a phone draws only what it supports.`) : '';
    // A cable that lists both ends (USB-C to Lightning) is only claimed for the Lightning phones.
    const usbC = has('usb-c') && !(cat === 'cables' && has('lightning'));
    out.push({
      q: ar ? `هل يعمل ${name} مع آيفون 16 وسامسونج جالاكسي؟` : `Does the ${name} work with iPhone 16 and Samsung Galaxy?`,
      a: usbC
        ? ar
          ? `نعم، عبر USB-C: وهو منفذ آيفون 15 وما بعده وجوالات سامسونج جالاكسي الحديثة.${has('lightning') ? ' وفيه طرف لايتنينج لآيفون 14 وما قبله.' : ''}${power}`
          : `Yes, over USB-C: the port on iPhone 15 and later and on recent Samsung Galaxy phones.${has('lightning') ? ' It also has a Lightning connector for iPhone 14 and earlier.' : ''}${power}`
        : ar
          ? `طرفه لايتنينج، وهو مناسب لآيفون 14 وما قبله. آيفون 15 وما بعده وجوالات سامسونج تستخدم USB-C وتحتاج إلى كابل USB-C.${power}`
          : `It has a Lightning connector, which fits iPhone 14 and earlier. iPhone 15 and later and Samsung phones use USB-C and need a USB-C cable.${power}`,
    });
  }

  const c = s?.commerce;
  if (c && c.shippingAvailable !== false) {
    const range = deliveryRange(c, lang);
    if (range || c.freeDelivery) {
      out.push({
        q: ar ? 'كم يستغرق التوصيل وكم تكلفته؟' : 'How long does delivery take and what does it cost?',
        a: [
          range ? (ar ? `يستغرق التوصيل داخل السعودية ${range}.` : `Delivery in Saudi Arabia takes ${range}.`) : '',
          c.freeDelivery ? (ar ? 'التوصيل مجاني داخل المملكة.' : 'Delivery is free across the Kingdom.') : ar ? 'تظهر رسوم التوصيل قبل تأكيد الطلب.' : 'The delivery fee is shown before you confirm the order.',
        ]
          .filter(Boolean)
          .join(' '),
      });
    }
  }

  const pay = s?.payments;
  const live = pay && !pay.sandbox;
  const methods = [
    live && pay.card ? (ar ? 'مدى والبطاقات الائتمانية' : 'mada and credit cards') : '',
    live && pay.applepay ? 'Apple Pay' : '',
    live && pay.stcpay ? 'STC Pay' : '',
    live && pay.tabby ? (ar ? 'تابي (4 دفعات)' : 'tabby (4 payments)') : '',
    pay?.cod ? (ar ? 'الدفع عند الاستلام' : 'cash on delivery') : '',
  ].filter(Boolean);
  if (methods.length) out.push({ q: ar ? 'ما طرق الدفع المتاحة؟' : 'How can I pay?', a: ar ? `يمكنك الدفع عبر: ${methods.join('، ')}. السعر بالريال السعودي.` : `You can pay with: ${methods.join(', ')}. Prices are in Saudi riyals.` });

  const months = Number(p.warrantyMonths ?? 0);
  const returnDays = c && c.returnsEnabled !== false ? Number(c.returnWindowDays ?? 0) : 0;
  if (months > 0 || returnDays > 0) {
    const w = months === 12 ? (ar ? 'سنة' : '1 year') : months === 24 ? (ar ? 'سنتين' : '2 years') : months % 12 === 0 ? (ar ? `${months / 12} سنوات` : `${months / 12} years`) : ar ? `${months} ${months <= 10 ? 'أشهر' : 'شهرًا'}` : `${months} months`;
    out.push({
      q: ar ? 'ما مدة الضمان والإرجاع؟' : 'What are the warranty and return periods?',
      a: [
        months > 0 ? (ar ? `الضمان لمدة ${w}.` : `The warranty lasts ${w}.`) : '',
        returnDays > 0 ? (ar ? `ويمكنك طلب الإرجاع خلال ${arDays(returnDays)} من الاستلام وفق سياسة الإرجاع.` : `You can request a return within ${enDays(returnDays)} of delivery, under the return policy.`) : '',
      ]
        .filter(Boolean)
        .join(' '),
    });
  }
  return out;
}
