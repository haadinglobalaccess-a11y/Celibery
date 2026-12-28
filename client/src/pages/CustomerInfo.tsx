import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Crumbs, ErrorState, Spinner } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { L } from '../lib/format';
import { useCached } from '../lib/hooks';
import { responsiveImg } from '../lib/media';
import { RichText } from '../components/RichText';
import { infoFacts, infoTitle, supportTopics } from '../lib/infoCopy';
import { useSeo } from '../lib/useSeo';
import type { HomeData } from '../lib/types';
import { useSettings } from '../state/settings';

export default function CustomerInfo({ mode }: { mode: 'about' | 'support' | 'contact' }) {
  const { t, lang, p } = useI18n();
  const settings = useSettings();
  const { data: home, error } = useCached<HomeData>('/api/home');
  const text = (en: string, ar: string) => lang === 'ar' ? ar : en;
  const title = mode === 'about' ? text('About CELIBERY', 'عن سيليبري') : mode === 'contact' ? text('Contact us', 'تواصل معنا') : text('How can we help?', 'كيف يمكننا مساعدتك؟');
  // Each page has its own description (duplicate descriptions weaken search results).
  const story = L(home?.brandStory.text, lang).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const description =
    mode === 'about'
      ? story || t.home.storyFallback
      : mode === 'contact'
        ? text('Contact CELIBERY International customer service in Saudi Arabia by email, phone or WhatsApp.', 'تواصل مع خدمة عملاء سيليبري إنترناشونال في السعودية عبر البريد الإلكتروني أو الهاتف أو واتساب.')
        : text('CELIBERY support: order tracking, delivery, payment, warranty and returns, and how to reach our team.', 'دعم سيليبري: تتبع الطلب والتوصيل والدفع والضمان والإرجاع وطرق التواصل مع فريقنا.');
  useSeo(mode === 'support' ? title : infoTitle(lang, mode), description, { fullTitle: mode !== 'support' });
  if (error && mode === 'about') return <ErrorState onRetry={() => window.location.reload()} />;
  if (!settings || (mode === 'about' && !home)) return <Spinner />;
  const business = settings.business;
  const facts = mode === 'support' ? null : infoFacts(lang, mode, settings.commerce);
  const contacts = [
    ...(business?.email ? [{ label: text('Email', 'البريد الإلكتروني'), value: business.email, href: `mailto:${business.email}` }] : []),
    ...(business?.phone ? [{ label: text('Phone', 'الهاتف'), value: business.phone, href: `tel:${business.phone}` }] : []),
    ...(business?.whatsappNumber ? [{ label: t.common.whatsapp, value: `+${business.whatsappNumber.replace(/\D/g, '')}`, href: `https://wa.me/${business.whatsappNumber.replace(/\D/g, '')}` }] : []),
  ];
  return <article className="container cx-info">
    <header className="cx-pagehead">
      <Crumbs items={[{ label: t.common.home, to: p('/') }, { label: title }]} />
      <span className="cx-eyebrow">CELIBERY INTERNATIONAL</span>
      <h1 className="cx-display">{title}</h1>
    </header>
    {mode === 'about' ? <section className="cx-info__story">
      <div>{L(home?.brandStory.text, lang) ? <RichText text={L(home?.brandStory.text, lang)} /> : null}
        <Link className="cx-btn cx-btn--solid" to={p('/shop')}>{t.nav.allProducts}</Link>
      </div>
      {home?.brandStory.imageUrl ? <img {...responsiveImg(home.brandStory.imageUrl, '(max-width: 767px) 100vw, 45vw')} alt={L(business?.name, lang) || 'CELIBERY'} decoding="async" /> : null}
    </section> : null}
    {mode !== 'about' ? <p className="cx-lead">{mode === 'contact'
      ? text('The CELIBERY team can help you choose the right product, follow your order, and answer delivery, warranty and returns questions. Include your order number if you have one, so we can help you faster.', 'فريق سيليبري يساعدك في اختيار المنتج المناسب ومتابعة طلبك وأسئلة التوصيل والضمان والإرجاع. اذكر رقم الطلب في رسالتك إن وجد حتى نخدمك أسرع.')
      : text('Find answers to common questions, track your order, and read the delivery, warranty and returns policies. If you need more help, contact us directly.', 'تجد هنا إجابات الأسئلة الشائعة وتتبع الطلب وسياسات التوصيل والضمان والإرجاع. إذا احتجت إلى مساعدة إضافية فتواصل معنا مباشرة.')}</p> : null}
    {mode !== 'about' ? <div className="cx-info__contacts">
      {contacts.map(contact => <a className="cx-info__card" key={contact.label} href={contact.href}>
        <span className="cx-eyebrow">{contact.label}</span><strong dir="ltr">{contact.value}</strong>
      </a>)}
    </div> : null}
    {facts ? <section className="cx-info__offer">
      <h2>{facts.heading}</h2>
      {mode === 'about' && home?.categories?.length ? <ul className="cx-info__cats">
        {home.categories.map(c => <li key={c.slug}><Link to={p(`/c/${c.slug}`)}>{L(c.name, lang)}</Link></li>)}
      </ul> : null}
      <ul>{facts.items.map(x => <li key={x}>{x}</li>)}</ul>
    </section> : null}
    {mode === 'support' ? <div className="cx-info__topics">
      {supportTopics(lang, settings.commerce).map((x) => <section key={x.path}>
        <h2>{x.title}</h2>
        <p>{x.text}</p>
        <Link to={p(x.path)}>{x.link}</Link>
      </section>)}
    </div> : null}
    <nav className="cx-info__links" aria-label={t.footer.help}>
      {[
        [p('/faq'), text('Frequently asked questions', 'الأسئلة الشائعة')],
        [p('/track'), t.nav.track],
        [p('/page/shipping'), t.footer.shipping],
        [p('/page/warranty'), t.footer.warranty],
        [p('/page/returns'), t.footer.returns],
        [p('/account'), t.nav.account],
      ].map(([href, label]) => <Link className="cx-info__card" key={href} to={href}><strong>{label}</strong><Icon name="external" className="icon icon--inline icon--flip-rtl" /></Link>)}
    </nav>
  </article>;
}
