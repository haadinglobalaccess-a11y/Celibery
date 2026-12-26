/**
 * Live store facts inside policy pages. A policy may contain placeholders such as
 * `{{returnWindowDays}}` or `{{crNumber}}`; they are filled from Admin → Settings every time the
 * page is served (storefront, crawler pages, support assistant). So the published policy can never
 * contradict what the system actually enforces (return window, warranty, delivery, payment methods),
 * and business details appear the moment they are entered in Settings.
 *
 * A line whose placeholder has no value (e.g. the CR number before it is entered) is left out
 * entirely, so visitors never see an empty field, a bracket or a guess. Unknown placeholders are
 * treated the same way.
 */
import { env } from '../../config/env';
import { getSettings } from '../../models';
import { availablePaymentMethods } from '../payments/payment.service';

type Lang = 'ar' | 'en';
type Loc = { ar?: string | null; en?: string | null } | null | undefined;
const L = (l: Loc, lang: Lang) => (lang === 'ar' ? l?.ar || l?.en : l?.en || l?.ar) || '';

const TOKEN = /\{\{\s*([a-zA-Z]+)\s*\}\}/g;

/**
 * Two standard lines of the privacy policy describe what the website does, so they follow what it
 * actually does — also in a policy approved earlier: the country lookup no longer exists, and "no
 * advertising cookies" is true only while no measurement tag is configured. Other wording is untouched.
 */
const COUNTRY_LOOKUP_LINE = /^- (?:An IP-to-country service, to show prices in your local currency\.|خدمة تحديد الدولة من عنوان IP، لعرض الأسعار بعملتك المحلية\.)\n?/gm;
const NO_ADS_EN = '- We do not use advertising cookies or cookies that track you across other websites.';
const NO_ADS_AR = '- لا نستخدم ملفات تعريف ارتباط إعلانية أو لتتبعك عبر مواقع أخرى.';
const ADS_EN =
  '- Only if you agree, we use analytics and advertising cookies (Google Analytics, Meta, TikTok and Snapchat) to measure visits and the results of our ads. If you place an order after agreeing, we also send these ad platforms the order value and items with your email and mobile number in a hashed form. You can change your choice at any time with "Cookie settings" at the bottom of every page.';
const ADS_AR =
  '- بموافقتك فقط، نستخدم ملفات تعريف ارتباط للتحليلات والإعلانات (Google Analytics وMeta وTikTok وSnapchat) لقياس الزيارات ونتائج إعلاناتنا. وإذا طلبت بعد موافقتك، نرسل إلى منصات الإعلان هذه قيمة الطلب ومنتجاته مع بريدك ورقم جوالك بصيغة مشفّرة (Hash). يمكنك تغيير اختيارك في أي وقت من "إعدادات ملفات الارتباط" أسفل كل صفحة.';
function privacyFacts(text: string, tracking: boolean): string {
  const out = text.replace(COUNTRY_LOOKUP_LINE, '');
  return tracking ? out.replace(NO_ADS_EN, () => ADS_EN).replace(NO_ADS_AR, () => ADS_AR) : out;
}

/** Replaces placeholders; drops every line that contains a placeholder without a value. */
export function renderPolicyText(stored: string, vars: Record<string, string>): string {
  const text = privacyFacts(stored ?? '', Boolean(vars.adTracking));
  if (!text.includes('{{')) return text;
  const out: string[] = [];
  for (const line of text.split('\n')) {
    let missing = false;
    const filled = line.replace(TOKEN, (_m, key: string) => {
      const v = vars[key];
      if (!v) missing = true;
      return v ?? '';
    });
    if (!missing) out.push(filled);
  }
  // Collapse blank runs left by removed lines, and drop a heading left with no content under it.
  const lines = out.join('\n').replace(/\n{3,}/g, '\n\n').split('\n');
  const kept = lines.filter((l, i) => {
    if (!/^#{1,6}\s/.test(l)) return true;
    const next = lines.slice(i + 1).find((x) => x.trim() !== '');
    return next !== undefined && !/^#{1,6}\s/.test(next);
  });
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Arabic counted noun for years/months; English plural. */
function period(months: number, lang: Lang): string {
  if (!months) return '';
  if (months % 12 === 0) {
    const y = months / 12;
    if (lang === 'en') return y === 1 ? '1 year' : `${y} years`;
    if (y === 1) return 'سنة واحدة';
    if (y === 2) return 'سنتين';
    return y <= 10 ? `${y} سنوات` : `${y} سنة`;
  }
  if (lang === 'en') return months === 1 ? '1 month' : `${months} months`;
  if (months === 1) return 'شهر واحد';
  if (months === 2) return 'شهرين';
  return months <= 10 ? `${months} أشهر` : `${months} شهرًا`;
}

function days(n: number, lang: Lang): string {
  if (lang === 'en') return n === 1 ? '1 day' : `${n} days`;
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومين';
  return n <= 10 ? `${n} أيام` : `${n} يومًا`;
}

const sar = (halalas: number | null | undefined, lang: Lang) => {
  const v = (Number(halalas ?? 0) / 100).toFixed(2).replace(/\.00$/, '');
  return lang === 'ar' ? `${v} ريال` : `SAR ${v}`;
};

/** Every placeholder available to policy pages, for one language. Empty string = not configured. */
export async function policyVars(lang: Lang): Promise<Record<string, string>> {
  const s = await getSettings();
  const b = s?.business;
  const c = s?.commerce;
  const m = availablePaymentMethods(s as never);
  const methods =
    lang === 'ar'
      ? [m.card ? 'مدى وفيزا وماستركارد' : '', m.applepay ? 'Apple Pay' : '', m.stcpay ? 'STC Pay' : '', m.tabby ? 'تابي (الدفع لاحقًا على أقساط)' : '', m.cod ? 'الدفع عند الاستلام (وفق الشروط الموضحة عند إتمام الطلب)' : '']
      : [m.card ? 'mada, Visa and Mastercard' : '', m.applepay ? 'Apple Pay' : '', m.stcpay ? 'STC Pay' : '', m.tabby ? 'Tabby (pay later in instalments)' : '', m.cod ? 'Cash on delivery (conditions shown at checkout)' : ''];
  const list = methods.filter(Boolean);
  const gatewayName: Record<string, string> = { myfatoorah: 'MyFatoorah', moyasar: 'Moyasar' };
  const providers = [gatewayName[m.gateway] ?? '', m.tabby ? (lang === 'ar' ? 'تابي' : 'Tabby') : ''].filter(Boolean);
  const phone = String(b?.phone ?? '').trim();
  const wa = String(b?.whatsappNumber ?? '').replace(/\D/g, '');
  const returnsOn = c?.returnsEnabled !== false;
  const windowDays = Number(c?.returnWindowDays ?? 7);
  const warrantyMonths = c?.warrantyEnabled ? Number(c?.warrantyMonths ?? 0) : 0;
  let deliveryCost = '';
  if (c?.freeDelivery) deliveryCost = lang === 'ar' ? 'مجاني لجميع المدن المتاحة في المملكة' : 'free to every city we serve in Saudi Arabia';
  else if (c?.freeDeliveryThreshold) deliveryCost = lang === 'ar' ? `${sar(c.deliveryFee, lang)}، ومجاني للطلبات بقيمة ${sar(c.freeDeliveryThreshold, lang)} فأكثر` : `${sar(c.deliveryFee, lang)}, free on orders of ${sar(c.freeDeliveryThreshold, lang)} or more`;
  else if (c?.deliveryFee) deliveryCost = sar(c.deliveryFee, lang);
  let site: string;
  try {
    site = new URL(env.PUBLIC_SITE_URL).host;
  } catch {
    site = '';
  }

  return {
    adTracking: s?.tracking?.ga4Id || s?.tracking?.metaPixelId || s?.tracking?.tiktokPixelId || s?.tracking?.snapPixelId ? '1' : '',
    storeName: L(b?.name as Loc, lang) || 'CELIBERY',
    legalName: L((b as { legalName?: Loc } | undefined)?.legalName, lang),
    address: L(b?.address as Loc, lang),
    crNumber: String(b?.crNumber ?? '').trim(),
    vatNumber: String(b?.vatNumber ?? '').trim(),
    email: String(b?.email ?? '').trim(),
    phone,
    whatsapp: wa ? `+${wa}` : '',
    supportHours: L((b as { supportHours?: Loc } | undefined)?.supportHours, lang),
    website: site,
    courier: String(c?.courierName ?? '').trim(),
    deliveryEstimate: L(c?.estimatedDelivery as Loc, lang),
    deliveryCost,
    vatRate: c?.vatRatePercent != null ? String(c.vatRatePercent) : '',
    returnWindowDays: returnsOn && windowDays > 0 ? String(windowDays) : '',
    returnWindow: returnsOn && windowDays > 0 ? days(windowDays, lang) : '',
    warrantyPeriod: period(warrantyMonths, lang),
    paymentMethods: list.length ? list.join(lang === 'ar' ? '، ' : ', ') : '',
    cashOnDelivery: m.cod ? (lang === 'ar' ? 'متاح' : 'available') : '',
    // Never empty: the privacy policy must always name the recipient category.
    paymentProviders: providers.length ? providers.join(lang === 'ar' ? ' و' : ' and ') : lang === 'ar' ? 'بوابات دفع مرخّصة في المملكة' : 'payment gateways licensed in Saudi Arabia',
  };
}

/** Renders a stored page (both languages) with the live store facts. */
export async function renderPolicyPage<T extends { body?: Loc }>(page: T): Promise<T> {
  const [ar, en] = await Promise.all([policyVars('ar'), policyVars('en')]);
  return { ...page, body: { ar: renderPolicyText(page.body?.ar ?? '', ar), en: renderPolicyText(page.body?.en ?? '', en) } };
}
