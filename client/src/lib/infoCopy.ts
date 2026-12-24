/**
 * Text for the About and Contact pages, built from the store settings.
 * The storefront has the same copy in server/src/modules/seo/info-copy.ts: keep both in sync,
 * so crawlers and people read the same page.
 */
export type InfoLang = 'ar' | 'en';
export type InfoCommerce = {
  freeDelivery?: boolean | null;
  vatRatePercent?: number | null;
  warrantyEnabled?: boolean | null;
  warrantyMonths?: number | null;
} | null | undefined;

/** Complete page titles (no suffix added): what the page is, for people searching in Saudi Arabia. */
export function infoTitle(lang: InfoLang, kind: 'about' | 'contact'): string {
  if (kind === 'about') return lang === 'ar' ? 'عن سيليبري | شواحن وباور بانك وإكسسوارات في السعودية' : 'About CELIBERY | Chargers, Power Banks & Accessories in Saudi Arabia';
  return lang === 'ar' ? 'تواصل مع سيليبري | خدمة العملاء في السعودية' : 'Contact CELIBERY | Customer Service in Saudi Arabia';
}

export function infoFacts(lang: InfoLang, kind: 'about' | 'contact', c: InfoCommerce): { heading: string; items: string[] } {
  const ar = lang === 'ar';
  if (kind === 'contact') {
    return {
      heading: ar ? 'بماذا نساعدك؟' : 'What we can help with',
      items: ar
        ? [
            'اختيار الشاحن أو الباور بانك أو الكيبل المناسب لجهازك.',
            'متابعة الطلب وموعد التوصيل.',
            'الضمان والإرجاع والاستبدال.',
            'أسئلة الدفع والفاتورة.',
            'لنخدمك أسرع: اذكر رقم الطلب واسم المنتج، وأرفق صورة إذا كانت المشكلة في المنتج.',
          ]
        : [
            'Choosing the right charger, power bank or cable for your device.',
            'Following your order and its delivery date.',
            'Warranty, returns and exchanges.',
            'Payment and invoice questions.',
            'To help you faster: include your order number and the product name, and a photo if the product has a problem.',
          ],
    };
  }
  const items: string[] = [];
  if (c?.freeDelivery) items.push(ar ? 'توصيل مجاني لجميع مدن المملكة العربية السعودية.' : 'Free delivery to every city in Saudi Arabia.');
  if (c?.warrantyEnabled && c?.warrantyMonths) items.push(ar ? `ضمان ${c.warrantyMonths} شهرًا على المنتجات.` : `${c.warrantyMonths}-month warranty on our products.`);
  items.push(
    c?.vatRatePercent
      ? ar ? `الأسعار بالريال السعودي وتشمل ضريبة القيمة المضافة ${c.vatRatePercent}%.` : `Prices in Saudi riyals, including ${c.vatRatePercent}% VAT.`
      : ar ? 'الأسعار بالريال السعودي.' : 'Prices in Saudi riyals.',
  );
  items.push(ar ? 'خدمة عملاء باللغتين العربية والإنجليزية.' : 'Customer service in Arabic and English.');
  return { heading: ar ? 'ماذا نقدم' : 'What we offer', items };
}
