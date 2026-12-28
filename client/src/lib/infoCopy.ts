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
  returnsEnabled?: boolean | null;
  returnWindowDays?: number | null;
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

export type SupportTopic = { title: string; text: string; path: string; link: string };

/**
 * Help topics on the Support page: a short answer and the page with the full details. Every figure comes
 * from the store settings, and a topic that is switched off there (returns, warranty) is not shown.
 */
export function supportTopics(lang: InfoLang, c: InfoCommerce): SupportTopic[] {
  const ar = lang === 'ar';
  /** Arabic counts 3 to 10 with the plural, larger numbers with the singular. */
  const count = (n: number, few: string, many: string) => `${n} ${n >= 3 && n <= 10 ? few : many}`;
  const topics: SupportTopic[] = [
    {
      title: ar ? 'أين طلبي؟' : 'Where is my order?',
      text: ar
        ? 'أدخل رقم الطلب مع البريد الإلكتروني أو رقم الجوال المستخدم في الطلب لترى حالته. عند شحن الطلب نرسل لك رقم التتبع.'
        : 'Enter your order number with the email or mobile number used for the order to see its status. When the order ships, we send you the tracking number.',
      path: '/track',
      link: ar ? 'تتبع طلبك' : 'Track your order',
    },
    {
      title: ar ? 'التوصيل' : 'Delivery',
      text: ar
        ? `نوصل داخل المملكة العربية السعودية${c?.freeDelivery ? '، والتوصيل مجاني' : ''}. تظهر المدن المتاحة وإجمالي الطلب كاملًا في صفحة إتمام الطلب قبل التأكيد.`
        : `We deliver within Saudi Arabia${c?.freeDelivery ? ', and delivery is free' : ''}. The available cities and the full order total are shown at checkout before you confirm.`,
      path: '/page/shipping',
      link: ar ? 'سياسة الشحن والتوصيل' : 'Shipping and delivery policy',
    },
  ];
  if (c?.returnsEnabled && c.returnWindowDays) {
    topics.push({
      title: ar ? 'الإرجاع والاستبدال' : 'Returns and exchanges',
      text: ar
        ? `يمكنك طلب الإرجاع خلال ${count(c.returnWindowDays, 'أيام', 'يومًا')} من تاريخ التسليم. افتح طلبك من حسابك أو من الرابط في رسالة التأكيد، ثم اختر «طلب إرجاع». إذا وصل المنتج معيبًا أو مختلفًا عن طلبك فنحن نتحمل تكلفة إرجاعه.`
        : `You can request a return within ${c.returnWindowDays} days of delivery. Open your order from your account or from the link in the confirmation message, then choose "Request a return". If the item arrives faulty or is not what you ordered, we pay the cost of returning it.`,
      path: '/page/returns',
      link: ar ? 'سياسة الاستبدال والاسترجاع' : 'Returns and exchange policy',
    });
  }
  if (c?.warrantyEnabled && c.warrantyMonths) {
    topics.push({
      title: ar ? 'الضمان' : 'Warranty',
      text: ar
        ? `يغطي الضمان عيوب التصنيع لمدة ${count(c.warrantyMonths, 'أشهر', 'شهرًا')} من تاريخ التسليم. للمطالبة به أرسل لنا رقم الطلب ووصف المشكلة، ويفضل إرفاق صورة أو مقطع فيديو.`
        : `The warranty covers manufacturing defects for ${c.warrantyMonths} months from delivery. To make a claim, send us your order number and a description of the problem, with a photo or video if you can.`,
      path: '/page/warranty',
      link: ar ? 'سياسة الضمان' : 'Warranty policy',
    });
  }
  topics.push({
    title: ar ? 'اختيار المنتج المناسب' : 'Choosing the right product',
    text: ar
      ? 'لست متأكدًا من الشاحن أو الباور بانك أو الكيبل المناسب لجهازك؟ اقرأ أدلتنا، أو أرسل لنا موديل جهازك وسنقترح عليك ما يناسبه.'
      : 'Not sure which charger, power bank or cable suits your device? Read our guides, or send us your device model and we will suggest what fits it.',
    path: '/blog',
    link: ar ? 'أدلة الشراء' : 'Buying guides',
  });
  return topics;
}
