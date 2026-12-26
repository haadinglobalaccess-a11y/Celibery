import { env } from '../../config/env';
import { notFound, unprocessable } from '../../lib/errors';
import { cleanLineText } from '../../lib/text';
import { clickToChat, whatsappNumber } from '../../integrations/notifications/whatsapp-channel';
import { Order, Product, Review, getSettings } from '../../models';

/**
 * "Please review your order" on WhatsApp, for delivered orders (Admin → Orders → order). Staff open the
 * prepared message and press Send, as with the order confirmation.
 *
 * The same neutral message goes to every customer: it asks for an honest opinion, offers nothing in
 * return and does not ask whether they were happy first. Google and the Saudi consumer rules treat
 * rewarded or selected reviews as misleading.
 */
export type ReviewRequestView = {
  available: boolean;
  reason: 'not_delivered' | 'no_number' | 'reviews_off' | null;
  message: string;
  link: string | null;
  requestedAt: Date | null;
  reviewed: boolean;
};

export async function reviewRequestView(orderId: string): Promise<ReviewRequestView> {
  const order = await Order.findById(orderId).select('orderNumber lang status contact customer items reviewRequestedAt').lean();
  if (!order) throw notFound('Order');
  const settings = await getSettings();
  const to = whatsappNumber(order.contact.phone);
  const base = { message: '', link: null, requestedAt: (order.reviewRequestedAt as Date | undefined) ?? null, reviewed: Boolean(await Review.exists({ order: order._id })) };
  if (!settings?.reviews?.enabled) return { ...base, available: false, reason: 'reviews_off' };
  if (order.status !== 'delivered') return { ...base, available: false, reason: 'not_delivered' };
  if (!to) return { ...base, available: false, reason: 'no_number' };

  const lang = order.lang === 'en' ? 'en' : 'ar';
  const ids = order.items.map((i) => i.product);
  const products = await Product.find({ _id: { $in: ids }, status: 'active' }).select('slug name').limit(5).lean();
  const site = env.PUBLIC_SITE_URL.replace(/\/$/, '');
  const names = products.map((p) => `• ${cleanLineText(p.name?.[lang] || p.name?.en)}${order.customer ? `\n${site}/${lang}/p/${p.slug}#reviews` : ''}`).join('\n');
  // Only an account that received the product can write on the product page; guests answer in the chat.
  const how = order.customer
    ? lang === 'ar'
      ? 'يمكنك كتابة تقييمك في صفحة المنتج بعد تسجيل الدخول، أو الرد هنا بتقييم من 1 إلى 5 مع رأيك.'
      : 'You can write your review on the product page after signing in, or reply here with a rating from 1 to 5 and your opinion.'
    : lang === 'ar'
      ? 'يمكنك الرد هنا بتقييم من 1 إلى 5 مع رأيك، وسننشره بموافقتك باسمك الأول فقط.'
      : 'You can reply here with a rating from 1 to 5 and your opinion. With your permission we publish it with your first name only.';
  const first = order.contact.name.trim().split(/\s+/)[0] ?? '';
  const message =
    lang === 'ar'
      ? `مرحبًا ${first}، معك سيليبري.\nوصل طلبك رقم ${order.orderNumber}، ونود معرفة رأيك الصريح في المنتج، سواء كان إيجابيًا أو سلبيًا:\n${names}\n\n${how}\n\nإذا واجهت أي مشكلة فأخبرنا هنا وسنساعدك.`
      : `Hello ${first}, this is CELIBERY.\nYour order ${order.orderNumber} has been delivered. We would like your honest opinion of the product, good or bad:\n${names}\n\n${how}\n\nIf anything is wrong, tell us here and we will help.`;
  return { ...base, available: true, reason: null, message, link: clickToChat.link(to, message) };
}

/** Staff opened WhatsApp with the message (WhatsApp does not tell us whether it was sent). */
export async function markReviewRequested(orderId: string) {
  const r = await Order.updateOne({ _id: orderId, status: 'delivered' }, { $set: { reviewRequestedAt: new Date() } });
  if (!r.matchedCount) throw unprocessable('NOT_DELIVERED', 'Reviews can be requested once the order is delivered.');
  return reviewRequestView(orderId);
}
