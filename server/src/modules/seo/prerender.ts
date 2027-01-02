import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../../config/env';
import { databaseReady } from '../../db/connect';
import { logger } from '../../lib/logger';
import { cached } from '../../lib/public-cache';
import { brandSpelling } from '../../lib/text';
import { Page, Product, getSettings } from '../../models';
import { getPublishedPost, listPublishedPosts } from '../blog/blog.service';
import * as catalog from '../catalog/catalog.service';
import { publicFaqPage } from '../faq/faq.service';
import { policyVars, renderPolicyText } from '../catalog/policy-vars';
import { isBot } from './bots';
import { TITLE_SUFFIX, categoryFacts, clipText, sarText, seoCopy } from './copy';
import { heroPicture, heroPreloadTags, homeDataTag, photoAttrs, trimmedLogo } from './hero-preload';
import { type InfoCommerce, infoFacts, infoTitle, supportTopics } from './info-copy';
import { pageDataTag } from './page-data';
import { type Qa, deliveryRange, productFaq } from './productFaq';
import { PRIVATE_PATH } from './route-status';

/**
 * Server-rendered pages for everybody (SEO, AEO, GEO, first paint).
 *
 * The storefront is a single-page app: without JavaScript its page is empty. On a single server
 * (Hostinger) every visitor — people, search engines, AI assistants, link previews, audit tools — gets
 * the same HTML: title, description, canonical, hreflang, Open Graph, schema.org JSON-LD, one H1, the
 * page's real content and its internal links, built from the data the storefront shows (no invented
 * claims). The app then takes over in the browser, starting from the same data (page-data.ts), so
 * nothing on screen turns into a loading state. On Vercel only crawlers are routed here (vercel.json).
 *
 * Head tags use the same selectors as client/src/lib/useSeo.ts, which updates them in place once
 * the app runs, so nothing is duplicated. Unknown products/categories/pages answer 404 (no soft-404).
 */

type Lang = 'ar' | 'en';
type Loc = { ar?: string | null; en?: string | null } | null | undefined;
type Crumb = { name: string; path: string };
type Built = {
  status: number;
  title: string;
  /** The title is already complete (homepage): no " | CELIBERY" suffix. */
  fullTitle?: boolean;
  description: string;
  h1?: string;
  body: string;
  noindex?: boolean;
  image?: string;
  ogType?: 'website' | 'product';
  ld?: Record<string, unknown>[];
  crumbs?: Crumb[];
  /** Homepage: the hero block, around the H1. */
  hero?: (h1: string) => string;
  /** Which page this is, for the styles of the server-rendered HTML (client/src/styles/ssr.css). */
  kind?: 'home' | 'list' | 'product' | 'text';
  /** Cart, checkout, account…: the app draws these; only the head is rendered. */
  shell?: boolean;
  /** Extra tags for this page (hero preload, homepage data). */
  headTags?: string;
};

// ---- small helpers ---------------------------------------------------------------------------

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const L = (v: Loc, lang: Lang) => brandSpelling(v?.[lang] || v?.[lang === 'ar' ? 'en' : 'ar'] || '').trim();
/** Stored text may hold light markup (rich text): crawlers get clean sentences. */
const plain = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\[([^\]\n]{1,200})\]\([^)\s]{1,1000}\)/g, '$1').replace(/[*_#>`]/g, '').replace(/[ \t]+/g, ' ').trim();
/** A category buying guide: one paragraph per line, "## " and "### " lines as headings, [label](link) as links. */
const guideHtml = (s: string, base: string) =>
  (s || '')
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => (x.startsWith('### ') ? `<h3>${esc(plain(x.slice(4)))}</h3>` : x.startsWith('## ') ? `<h2>${esc(plain(x.slice(3)))}</h2>` : richHtml(x, base)))
    .join('');

const paras = (s: string) =>
  plain(s)
    .split(/\n\s*\n|\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => `<p>${esc(x)}</p>`)
    .join('');
/**
 * Policy pages for crawlers: the same Markdown subset as the storefront renderer (## / ### headings,
 * "- " and "1. " lists, **bold**, [label](link)) as semantic HTML, so search engines see the real
 * structure. Links are kept only for same-site paths and https URLs; everything is escaped.
 */
export function policyHtml(md: string, base: string) {
  const SAFE = /^https:\/\/[^\s/\\]+(?:[/?#][^\s]*)?$|^\/(?![/\\])[^\s]*$/i;
  const inline = (x: string) =>
    esc(x)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]\n]{1,200})\]\(([^)\s]{1,1000})\)/g, (_m, label: string, url: string) => {
        const raw = url.replace(/&amp;/g, '&');
        if (!SAFE.test(raw)) return label;
        return `<a href="${esc(raw.startsWith('/') ? base + raw : raw)}">${label}</a>`;
      });
  const out: string[] = [];
  let list: string[] = [];
  let kind: 'ul' | 'ol' = 'ul';
  let para: string[] = [];
  const flushList = () => {
    if (list.length) out.push(`<${kind}>${list.map((l) => `<li>${inline(l)}</li>`).join('')}</${kind}>`);
    list = [];
  };
  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      flushList();
      flushPara();
      continue;
    }
    const ordered = /^\d{1,3}[.)] (.*)$/.exec(line);
    const h = /^(#{2,3}) (.*)$/.exec(line);
    if (h) {
      flushList();
      flushPara();
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    } else if (/^[-*] /.test(line) || ordered) {
      flushPara();
      const k = ordered ? 'ol' : 'ul';
      if (list.length && kind !== k) flushList();
      kind = k;
      list.push(ordered ? ordered[1] : line.slice(2));
    } else if (line.startsWith('> ')) {
      flushList();
      flushPara();
      out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`);
    } else {
      flushList();
      para.push(line);
    }
  }
  flushList();
  flushPara();
  return out.join('');
}
/**
 * Storefront rich text (paragraphs, "### " sub-headings, "- " lists, **bold**) as HTML for crawlers.
 * With `base` (blog articles), [label](link) becomes a link for same-site paths and https URLs, as on
 * the storefront (components/RichText.tsx); other links stay as their label.
 */
export function richHtml(s: string, base?: string) {
  const SAFE = /^https:\/\/[^\s/\\]+(?:[/?#][^\s]*)?$|^\/(?![/\\])[^\s]*$/i;
  const inline = (x: string) => {
    const html = esc(x).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return html.replace(/\[([^\]\n]{1,200})\]\(([^)\s]{1,1000})\)/g, (_m, label: string, url: string) => {
      const raw = url.replace(/&amp;/g, '&');
      if (base === undefined || !SAFE.test(raw)) return label;
      return `<a href="${esc(raw.startsWith('/') ? base + raw : raw)}">${label}</a>`;
    });
  };
  const out: string[] = [];
  const blocks = s
    .replace(/<[^>]+>/g, ' ')
    .split(/\r?\n\s*\r?\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  for (const block of blocks) {
    let list: string[] = [];
    let para: string[] = [];
    const flushPara = () => {
      if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
      para = [];
    };
    const flushList = () => {
      if (list.length) out.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>`);
      list = [];
    };
    for (const raw of block.split(/\r?\n/)) {
      const l = raw.trim();
      if (!l) continue;
      if (/^#{2,4}\s+/.test(l)) {
        flushPara();
        flushList();
        out.push(`<h2>${inline(l.replace(/^#{2,4}\s+/, ''))}</h2>`);
      } else if (/^[-•]\s+/.test(l)) {
        flushPara();
        list.push(l.replace(/^[-•]\s+/, ''));
      } else {
        flushList();
        para.push(l);
      }
    }
    flushPara();
    flushList();
  }
  return out.join('');
}

const clip = (s: string, n = 158) => clipText(plain(s), n);
const sar = sarText;
const abs = (url: string | undefined | null, base: string) => {
  if (!url) return '';
  try {
    return new URL(url, base).href;
  } catch {
    return '';
  }
};

const T = {
  ar: {
    brand: 'سيليبري',
    home: 'الرئيسية',
    shop: 'كل المنتجات',
    categories: 'تسوق حسب الفئة',
    bundles: 'الباقات وأطقم الهدايا',
    faq: 'الأسئلة الشائعة',
    about: 'عن سيليبري',
    contact: 'تواصل معنا',
    support: 'مركز الدعم',
    supportTitle: 'كيف يمكننا مساعدتك؟',
    faqTitle: 'الأسئلة الشائعة',
    contactDesc: 'تواصل مع خدمة عملاء سيليبري إنترناشونال في السعودية عبر البريد الإلكتروني أو الهاتف أو واتساب.',
    supportDesc: 'دعم سيليبري: تتبع الطلب والتوصيل والدفع والضمان والإرجاع وطرق التواصل مع فريقنا.',
    bundlesDesc: 'أطقم جاهزة للسفر والعمرة والهدايا.',
    track: 'تتبع الطلب',
    blog: 'المدونة',
    blogTitle: 'مدونة سيليبري وأدلة الشراء',
    blogDesc: 'أدلة شراء ونصائح من سيليبري: كيف تختار الباور بانك والشاحن والكابل المناسب لجوالك وسفرك.',
    productsInArticle: 'المنتجات المناسبة لهذا الدليل',
    moreArticles: 'مقالات أخرى',
    guides: 'أدلة تساعدك على الاختيار',
    supportIntro: 'تجد هنا إجابات الأسئلة الشائعة وتتبع الطلب وسياسات التوصيل والضمان والإرجاع. إذا احتجت إلى مساعدة إضافية فتواصل معنا مباشرة.',
    contactIntro: 'فريق سيليبري يساعدك في اختيار المنتج المناسب ومتابعة طلبك وأسئلة التوصيل والضمان والإرجاع. اذكر رقم الطلب في رسالتك إن وجد حتى نخدمك أسرع.',
    policies: 'السياسات',
    featured: 'منتجات مختارة',
    related: 'منتجات ذات صلة',
    specs: 'المواصفات',
    delivery: 'التوصيل داخل السعودية',
    rating: (avg: string, n: number) => `التقييم ${avg} من 5 (${n})`,
    compare: 'قارن المنتجات',
    compareCols: { name: 'المنتج', capacity: 'السعة', power: 'القدرة القصوى', ports: 'المنافذ', weight: 'الوزن', flight: 'في الطائرة', price: 'السعر' },
    flight: { cabin: 'مسموح في المقصورة', approval: 'بموافقة شركة الطيران', no: 'غير مسموح' },
    inStock: 'متوفر',
    outOfStock: 'غير متوفر حالياً',
    priceVat: 'السعر شامل ضريبة القيمة المضافة',
    products: (n: number) => `${n} منتج`,
    heroTitle: 'طاقة تواكب يومك',
    heroSubtitle: 'شواحن وباور بانك وكابلات وسماعات مصممة للاستخدام اليومي في المملكة.',
    story: 'سيليبري إنترناشونال علامة تجارية متخصصة في إكسسوارات الشحن والتقنية للسوق السعودي.',
    notFound: 'الصفحة غير موجودة',
    notFoundText: 'لم نعثر على هذه الصفحة. تصفح المنتجات أو عد إلى الرئيسية.',
    other: 'English',
    email: 'البريد الإلكتروني',
    phone: 'الهاتف',
    whatsapp: 'واتساب',
  },
  en: {
    brand: 'CELIBERY',
    home: 'Home',
    shop: 'All products',
    categories: 'Shop by category',
    bundles: 'Bundles & Gift Kits',
    faq: 'FAQ',
    about: 'About CELIBERY',
    contact: 'Contact us',
    support: 'Support center',
    supportTitle: 'How can we help?',
    faqTitle: 'Frequently asked questions',
    contactDesc: 'Contact CELIBERY International customer service in Saudi Arabia by email, phone or WhatsApp.',
    supportDesc: 'CELIBERY support: order tracking, delivery, payment, warranty and returns, and how to reach our team.',
    bundlesDesc: 'Ready-made kits for travel, Umrah and gifting.',
    track: 'Track order',
    blog: 'Blog',
    blogTitle: 'CELIBERY blog and buying guides',
    blogDesc: 'Buying guides and tips from CELIBERY: how to choose the right power bank, charger and cable for your phone and travel.',
    productsInArticle: 'Shop the products in this guide',
    moreArticles: 'More articles',
    guides: 'Guides to help you choose',
    supportIntro: 'Find answers to common questions, track your order, and read the delivery, warranty and returns policies. If you need more help, contact us directly.',
    contactIntro: 'The CELIBERY team can help you choose the right product, follow your order, and answer delivery, warranty and returns questions. Include your order number if you have one, so we can help you faster.',
    policies: 'Policies',
    featured: 'Featured products',
    related: 'Related products',
    specs: 'Specifications',
    delivery: 'Delivery in Saudi Arabia',
    rating: (avg: string, n: number) => `Rated ${avg} out of 5 (${n})`,
    compare: 'Compare the products',
    compareCols: { name: 'Product', capacity: 'Capacity', power: 'Maximum power', ports: 'Ports', weight: 'Weight', flight: 'On a plane', price: 'Price' },
    flight: { cabin: 'Allowed in the cabin', approval: 'With airline approval', no: 'Not allowed' },
    inStock: 'In stock',
    outOfStock: 'Currently out of stock',
    priceVat: 'Price includes VAT',
    products: (n: number) => `${n} product${n === 1 ? '' : 's'}`,
    heroTitle: 'Power that keeps up with your day',
    heroSubtitle: 'Chargers, power banks, cables and audio designed for everyday life in Saudi Arabia.',
    story: 'CELIBERY International is a charging and tech accessories brand for the Saudi market.',
    notFound: 'Page not found',
    notFoundText: 'We could not find this page. Browse the products or go back to the homepage.',
    other: 'العربية',
    email: 'Email',
    phone: 'Phone',
    whatsapp: 'WhatsApp',
  },
};

type ListProduct = { _id: unknown; slug: string; name?: Loc; shortDescription?: Loc; price: number; compareAtPrice?: number | null; images?: { url: string }[]; stock?: number; dataSource?: string };
const LIST_FIELDS = 'slug name shortDescription price compareAtPrice images stock dataSource';

async function activeProducts(filter: Record<string, unknown> = {}, limit = 300): Promise<ListProduct[]> {
  return Product.find({ status: 'active', ...filter }).select(LIST_FIELDS).sort({ featured: -1, sortOrder: 1, createdAt: -1, _id: 1 }).limit(limit).lean() as unknown as Promise<ListProduct[]>;
}

/** `eager`: how many photos are on the first screen (the rest load when scrolled to). */
function productList(items: ListProduct[], lang: Lang, base: string, eager = 0) {
  if (!items.length) return '';
  return `<ul class="seo-products">${items
    .map((p, i) => {
      const img = p.images?.[0]?.url;
      return `<li><a href="${base}/${lang}/p/${esc(p.slug)}">${img ? `<img ${photoAttrs(img, CARD_SIZES)} alt="${esc(L(p.name, lang))}" width="400" height="400"${i < eager ? '' : ' loading="lazy"'}>` : ''}<span>${esc(L(p.name, lang))}</span></a> <span class="seo-price">${esc(sar(p.price, lang))}</span>${L(p.shortDescription, lang) ? ` <span class="seo-text">${esc(clip(L(p.shortDescription, lang), 140))}</span>` : ''}</li>`;
    })
    .join('')}</ul>`;
}

/** Same slots as the storefront's product cards, so the app reuses the downloaded photo. */
const CARD_SIZES = '(max-width: 767px) 50vw, (max-width: 1279px) 30vw, 22vw';
const GALLERY_SIZES = '(max-width: 899px) 100vw, 50vw';
/** Thumbnails are 64px wide (client InteractiveProductGallery THUMB_SIZES). */
const THUMB_SIZES = '64px';

type Guide = { slug: string; title?: Loc; excerpt?: Loc };
const guideList = (guides: Guide[] | undefined, lang: Lang, base: string) =>
  guides?.length
    ? `<section><h2>${esc(T[lang].guides)}</h2><ul>${guides.map((g) => `<li><a href="${base}/${lang}/blog/${esc(g.slug)}">${esc(L(g.title, lang))}</a>${L(g.excerpt, lang) ? `<p>${esc(L(g.excerpt, lang))}</p>` : ''}</li>`).join('')}</ul></section>`
    : '';
const itemListLd = (items: ListProduct[], lang: Lang, base: string, name: string) => ({
  '@type': 'ItemList',
  name,
  numberOfItems: items.length,
  itemListElement: items.slice(0, 100).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${base}/${lang}/p/${p.slug}`, name: L(p.name, lang) })),
});

// ---- pages -----------------------------------------------------------------------------------

type SettingsT = Awaited<ReturnType<typeof getSettings>>;

/** A social profile's own address: links copied from an app carry share tracking (?share_id=…). */
export const profileUrl = (u: string) => (/^https?:\/\/([a-z]+\.)*(instagram|snapchat|tiktok|x|twitter)\.com\//i.test(u) ? u.replace(/[?#].*$/, '') : u);

/**
 * Addresses that identify a profile (schema.org sameAs). Short links and share links copied from an app
 * only redirect, so they identify nothing and are left out. Same rule in client/src/pages/Home.tsx.
 */
export const isProfileUrl = (u: unknown): u is string =>
  typeof u === 'string' && /^https?:\/\//.test(u) && !/^https?:\/\/(vm|vt)\.tiktok\.com|^https?:\/\/([a-z]+\.)*tiktok\.com\/t\/|^https?:\/\/([a-z]+\.)*facebook\.com\/share|^https?:\/\/(fb\.me|t\.co|youtu\.be|bit\.ly)\//i.test(u);

/** The store as an entity: every page links to it (Offer seller, publisher) by @id. Only real settings. */
function organizationLd(settings: SettingsT, lang: Lang, base: string) {
  const b = settings?.business;
  const name = L(b?.name as Loc, lang) || 'CELIBERY International';
  const social = Object.values((b as { social?: Record<string, string> } | undefined)?.social ?? {}).filter(isProfileUrl).map(profileUrl);
  const logo = abs((settings?.brand as { logoUrl?: string } | undefined)?.logoUrl, base) || `${base}/brand/celibery-logo-480.png`;
  const legal = L((b as { legalName?: Loc } | undefined)?.legalName, lang);
  return {
    '@type': 'Organization',
    '@id': `${base}/#organization`,
    name,
    ...(legal ? { legalName: legal } : {}),
    url: `${base}/${lang}`,
    logo,
    ...(social.length ? { sameAs: social } : {}),
    ...(b?.vatNumber ? { vatID: b.vatNumber } : {}),
    ...(b?.crNumber ? { identifier: { '@type': 'PropertyValue', name: 'Commercial Registration', value: b.crNumber } } : {}),
    ...(L(b?.address as Loc, lang) ? { address: { '@type': 'PostalAddress', streetAddress: L(b?.address as Loc, lang), addressCountry: 'SA' } } : {}),
    ...(b?.email || b?.phone
      ? { contactPoint: { '@type': 'ContactPoint', contactType: 'customer service', areaServed: 'SA', availableLanguage: ['ar', 'en'], ...(b?.email ? { email: b.email } : {}), ...(b?.phone ? { telephone: b.phone } : {}) } }
      : {}),
  };
}

const websiteLd = (lang: Lang, base: string, name: string) => ({
  '@type': 'WebSite',
  '@id': `${base}/#website`,
  name,
  url: `${base}/${lang}`,
  inLanguage: lang === 'ar' ? 'ar-SA' : 'en-SA',
  publisher: { '@id': `${base}/#organization` },
});

/**
 * Shipping and returns for Product offers (Google merchant listings), only from what Settings
 * enforce at checkout. Delivery zones with their own fees make the cost vary by city: then no
 * shipping rate is claimed.
 */
function offerPolicyLd(settings: SettingsT, price: number, currency: string) {
  const c = (settings?.commerce ?? {}) as {
    freeDelivery?: boolean;
    deliveryFee?: number;
    freeDeliveryThreshold?: number | null;
    returnsEnabled?: boolean;
    returnWindowDays?: number;
    deliveryDaysMin?: number | null;
    deliveryDaysMax?: number | null;
    shippingZones?: { active?: boolean; freeDelivery?: boolean; deliveryFee?: number }[];
  };
  const out: Record<string, unknown> = {};
  const zonesWithFees = (c.shippingZones ?? []).some((z) => z.active !== false && !z.freeDelivery && Number(z.deliveryFee) > 0);
  let rate: number | null = null;
  if (!zonesWithFees) {
    if (c.freeDelivery) rate = 0;
    else if (c.freeDeliveryThreshold && price >= c.freeDeliveryThreshold) rate = 0;
    else if (Number(c.deliveryFee) > 0) rate = Number(c.deliveryFee);
  }
  if (rate !== null) {
    out.shippingDetails = {
      '@type': 'OfferShippingDetails',
      shippingRate: { '@type': 'MonetaryAmount', value: (rate / 100).toFixed(2), currency },
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'SA' },
      ...(c.deliveryDaysMax
        ? { deliveryTime: { '@type': 'ShippingDeliveryTime', transitTime: { '@type': 'QuantitativeValue', minValue: Math.min(c.deliveryDaysMin ?? c.deliveryDaysMax, c.deliveryDaysMax), maxValue: c.deliveryDaysMax, unitCode: 'DAY' } } }
        : {}),
    };
  }
  const days = Number(c.returnWindowDays ?? 7); // same default as the returns policy page and the return rules
  if (c.returnsEnabled === false) out.hasMerchantReturnPolicy = { '@type': 'MerchantReturnPolicy', applicableCountry: 'SA', returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted' };
  else if (days > 0)
    out.hasMerchantReturnPolicy = {
      '@type': 'MerchantReturnPolicy',
      applicableCountry: 'SA',
      returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
      merchantReturnDays: days,
      // From the published Return Policy: products are collected or dropped off (sent back, not
      // returned in a shop). Return fees are left out until the store owner decides them (23 Dec 2026).
      returnMethod: 'https://schema.org/ReturnByMail',
    };
  return out;
}

type Ctx = { lang: Lang; base: string; settings: Awaited<ReturnType<typeof getSettings>>; categories: Awaited<ReturnType<typeof catalog.listCategories>> };

async function homePage(c: Ctx): Promise<Built> {
  const { lang, base, settings } = c;
  const t = T[lang];
  const seoTitle = L(settings?.seo?.title as Loc, lang);
  const sc = (settings?.commerce ?? {}) as { freeDelivery?: boolean; shippingAvailable?: boolean; codEnabled?: boolean; warrantyEnabled?: boolean; warrantyMonths?: number };
  const desc =
    L(settings?.seo?.description as Loc, lang) ||
    seoCopy.homeDescription(lang, { freeDelivery: sc.shippingAvailable !== false && sc.freeDelivery, cod: sc.codEnabled, warrantyMonths: sc.warrantyEnabled ? sc.warrantyMonths : 0 });
  const [featured, faq, home] = await Promise.all([activeProducts({}, 24), publicFaqPage().catch(() => null), catalog.homePayload().catch(() => null)]);
  const story = L((settings?.homepage as { brandStory?: Loc } | undefined)?.brandStory, lang) || t.story;
  const faqs = (faq?.items ?? []).filter((f) => L(f.question, lang) && L(f.answer, lang)).slice(0, 8);
  const name = L(settings?.business?.name as Loc, lang) || 'CELIBERY International';
  const logo = abs((settings?.brand as { logoUrl?: string } | undefined)?.logoUrl, base);
  const body = [
    `<p>${esc(desc)}</p>`,
    `<section><h2>${esc(t.categories)}</h2><ul>${c.categories.map((x) => `<li><a href="${base}/${lang}/c/${esc(x.slug)}">${esc(L(x.name as Loc, lang))}</a> (${esc(t.products(x.productCount))})</li>`).join('')}</ul></section>`,
    featured.length ? `<section><h2>${esc(t.featured)}</h2>${productList(featured, lang, base)}<p><a href="${base}/${lang}/shop">${esc(t.shop)}</a></p></section>` : '',
    `<section><h2>${esc(t.about)}</h2>${paras(story)}</section>`,
    faqs.length ? `<section><h2>${esc(t.faq)}</h2>${faqs.map((f) => `<h3>${esc(L(f.question, lang))}</h3>${paras(L(f.answer, lang))}`).join('')}<p><a href="${base}/${lang}/faq">${esc(t.faq)}</a></p></section>` : '',
  ].join('');
  return {
    status: 200,
    title: seoTitle || seoCopy.homeTitle(lang),
    fullTitle: true,
    description: clip(desc),
    h1: seoTitle || seoCopy.homeTitle(lang),
    kind: 'home',
    hero: home && home.hero.enabled !== false ? (h1) => heroPicture(home, lang, h1) : undefined,
    headTags: home ? `${heroPreloadTags(home, lang)}\n${homeDataTag(home)}` : undefined,
    body,
    image: logo || undefined,
    ld: [
      websiteLd(lang, base, name),
      ...(faqs.length ? [{ '@type': 'FAQPage', mainEntity: faqs.map((f) => ({ '@type': 'Question', name: L(f.question, lang), acceptedAnswer: { '@type': 'Answer', text: plain(L(f.answer, lang)) } })) }] : []),
    ],
  };
}

async function shopPage(c: Ctx): Promise<Built> {
  const { lang, base } = c;
  const t = T[lang];
  const items = await activeProducts();
  const desc = seoCopy.shopDescription(lang, c.categories.map((x) => L(x.name as Loc, lang)));
  return {
    status: 200,
    kind: 'list',
    title: seoCopy.shopTitle(lang),
    description: clip(desc),
    h1: t.shop,
    body: `<nav aria-label="${esc(t.categories)}"><ul>${c.categories.map((x) => `<li><a href="${base}/${lang}/c/${esc(x.slug)}">${esc(L(x.name as Loc, lang))}</a></li>`).join('')}</ul></nav>${productList(items, lang, base, 4)}`,
    crumbs: [{ name: t.shop, path: '/shop' }],
    ld: [{ '@type': 'CollectionPage', name: t.shop, url: `${base}/${lang}/shop`, mainEntity: itemListLd(items, lang, base, t.shop) }],
  };
}

type CompareRow = ReturnType<typeof catalog.compareRows>[number];
/** The comparison table the app shows under a category's products (client CompareTable.tsx). */
function compareHtml(rows: CompareRow[], lang: Lang, base: string) {
  if (!rows.length) return '';
  const t = T[lang];
  const c = t.compareCols;
  const cols: [string, (r: CompareRow) => string][] = [
    [c.name, (r) => `<a href="${base}/${lang}/p/${esc(r.slug)}">${esc(L(r.name, lang))}</a>`],
    [c.capacity, (r) => (r.capacityMah ? esc(`${r.capacityMah.toLocaleString('en-US')} mAh`) : '')],
    [c.power, (r) => (r.powerW ? esc(`${r.powerW}W`) : '')],
    [c.ports, (r) => esc(L(r.ports, lang) || r.connectors.map((x) => CONNECTOR_TEXT[x] ?? x).join(lang === 'ar' ? '، ' : ', '))],
    [c.weight, (r) => esc(L(r.weight, lang))],
    [c.flight, (r) => (r.flight ? esc(t.flight[r.flight]) : '')],
    [c.price, (r) => esc(sar(r.price, lang))],
  ];
  const shown = cols.filter(([, cell]) => rows.some((r) => cell(r)));
  return `<section><h2>${esc(t.compare)}</h2><div class="seo-table"><table><thead><tr>${shown.map(([h]) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${shown.map(([, cell], i) => (i ? `<td>${cell(r) || '—'}</td>` : `<th scope="row">${cell(r)}</th>`)).join('')}</tr>`).join('')}</tbody></table></div></section>`;
}
const CONNECTOR_TEXT: Record<string, string> = { 'usb-c': 'USB-C', 'usb-a': 'USB-A', lightning: 'Lightning', 'micro-usb': 'Micro-USB', magsafe: 'MagSafe', wireless: 'Wireless', bluetooth: 'Bluetooth', 'aux-3.5mm': '3.5 mm', 'car-12v': '12V' };

async function categoryPage(c: Ctx, slug: string): Promise<Built | null> {
  const { lang, base } = c;
  const t = T[lang];
  // Same data as the storefront's category header and filters (cached), so the description matches.
  const found = await catalog.getCategory(slug).catch(() => null);
  if (!found) return null;
  const cat = found.category;
  const items = await activeProducts({ category: cat._id });
  const name = L(cat.name as Loc, lang);
  const own = L((cat as { description?: Loc }).description, lang);
  const desc = own || seoCopy.categoryDescription(lang, name, categoryFacts(found.facets as Parameters<typeof categoryFacts>[0]), slug);
  const seo = (cat as { seo?: { title?: Loc; description?: Loc } }).seo;
  const others = c.categories.filter((x) => x.slug !== slug);
  const guide = L((cat as { guide?: Loc }).guide, lang);
  const faqs = ((cat as { faqs?: { question?: Loc; answer?: Loc }[] }).faqs ?? []).map((f) => ({ q: L(f.question, lang), a: L(f.answer, lang) })).filter((f) => f.q && f.a);
  const guideBlock = guide || faqs.length
    ? `<section>${guideHtml(guide, base)}${faqs.length ? `<h2>${esc(t.faq)}</h2>${faqs.map((f) => `<h3>${esc(f.q)}</h3>${paras(f.a)}`).join('')}` : ''}</section>`
    : '';
  return {
    status: 200,
    kind: 'list',
    title: L(seo?.title, lang) || seoCopy.categoryTitle(lang, name, slug),
    description: clip(L(seo?.description, lang) || desc),
    h1: name,
    // An empty category is a thin page: crawlable (links still followed) but kept out of the index.
    noindex: items.length === 0,
    // Only the category's own text is page content (the storefront shows it too); the automatic
    // summary is used for the meta description alone.
    body: `${paras(own)}${productList(items, lang, base, 4)}${compareHtml(found.compare, lang, base)}${guideBlock}${guideList(found.guides as Guide[], lang, base)}${others.length ? `<nav aria-label="${esc(t.categories)}"><h2>${esc(t.categories)}</h2><ul>${others.map((x) => `<li><a href="${base}/${lang}/c/${esc(x.slug)}">${esc(L(x.name as Loc, lang))}</a></li>`).join('')}</ul></nav>` : ''}`,
    image: (cat as { image?: { url?: string } }).image?.url || items[0]?.images?.[0]?.url,
    crumbs: [
      { name: t.shop, path: '/shop' },
      { name, path: `/c/${slug}` },
    ],
    ld: [
      { '@type': 'CollectionPage', name, url: `${base}/${lang}/c/${slug}`, ...(desc ? { description: clip(desc, 300) } : {}), mainEntity: itemListLd(items, lang, base, name) },
      ...(faqs.length ? [{ '@type': 'FAQPage', mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: plain(f.a) } })) }] : []),
    ],
  };
}

type FullProduct = Awaited<ReturnType<typeof catalog.getProduct>> & {
  name?: Loc;
  shortDescription?: Loc;
  description?: Loc;
  specs?: { label?: Loc; value?: Loc }[];
  seo?: { title?: Loc; description?: Loc };
  category?: { slug?: string; name?: Loc } | null;
  images?: { url: string; alt?: Loc }[];
  related?: ListProduct[];
  guides?: Guide[];
  sku?: string;
  model?: string;
  gtin?: string;
  isBundle?: boolean;
  warrantyMonths?: number;
  price: number;
  compareAtPrice?: number | null;
  available?: boolean;
  dataSource?: string;
  reviews?: { average?: number; count?: number } | null;
  attributes?: { capacityMah?: number | null; powerW?: number | null; connectors?: string[] | null; color?: { name?: Loc } | null } | null;
};

async function productPage(c: Ctx, slug: string): Promise<Built | null> {
  const { lang, base, settings } = c;
  const t = T[lang];
  let p: FullProduct;
  try {
    p = (await catalog.getProduct(slug)) as FullProduct;
  } catch {
    return null;
  }
  const name = L(p.name, lang);
  const price = sar(p.price, lang);
  const short = L(p.shortDescription, lang);
  const long = L(p.description, lang);
  const desc = L(p.seo?.description, lang) || seoCopy.productDescription(lang, { name, text: short || long, price: p.price, inStock: Boolean(p.available) });
  const cat = p.category && typeof p.category === 'object' ? p.category : null;
  const specs = (p.specs ?? []).filter((s) => L(s.label, lang) && L(s.value, lang));
  const gallery = (p.images ?? []).filter((i) => i.url);
  const images = gallery.map((i) => i.url);
  const url = `${base}/${lang}/p/${slug}`;
  const related = (p.related ?? []) as ListProduct[];
  // The page's own questions and answers, as shown by the app (client ProductFaq.tsx).
  const store = await catalog.publicSettings();
  const faqs: Qa[] = p.dataSource === 'demo' ? [] : productFaq(p, store as Parameters<typeof productFaq>[1], lang);
  const range = p.available && store.commerce.shippingAvailable ? deliveryRange(store.commerce, lang) : '';
  const body = [
    // Alt text: the admin's own description of the photo, else the product name (numbered after the first).
    gallery.length ? `<div class="ssr-gallery">${gallery.slice(0, 8).map((im, i) => `<img ${photoAttrs(im.url, i === 0 ? GALLERY_SIZES : THUMB_SIZES)} alt="${esc(L(im.alt, lang) || (i === 0 ? name : `${name} ${i + 1}`))}" width="1200" height="1200"${i === 0 ? ' fetchpriority="high"' : ' loading="lazy"'}>`).join('')}</div>` : '',
    `<p><strong>${esc(price)}</strong> — ${esc(t.priceVat)}. ${esc(p.available ? t.inStock : t.outOfStock)}.${range ? ` ${esc(t.delivery)}: ${esc(range)}.` : ''}</p>`,
    settings?.reviews?.enabled && p.reviews?.count ? `<p>${esc(t.rating(Number(p.reviews.average ?? 0).toFixed(1), p.reviews.count))}</p>` : '',
    p.sku ? `<p>SKU: ${esc(p.sku)}${p.model ? ` · ${lang === 'ar' ? 'الموديل' : 'Model'}: ${esc(p.model)}` : ''}</p>` : '',
    short ? `<p>${esc(short)}</p>` : '',
    long ? `<section>${richHtml(long)}</section>` : '',
    specs.length ? `<section><h2>${esc(t.specs)}</h2><table><tbody>${specs.map((s) => `<tr><th scope="row">${esc(L(s.label, lang))}</th><td>${esc(L(s.value, lang))}</td></tr>`).join('')}</tbody></table></section>` : '',
    faqs.length ? `<section><h2>${esc(t.faq)}</h2>${faqs.map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('')}</section>` : '',
    cat?.slug ? `<p><a href="${base}/${lang}/c/${esc(cat.slug)}">${esc(L(cat.name, lang))}</a></p>` : '',
    guideList(p.guides, lang, base),
    related.length ? `<section><h2>${esc(t.related)}</h2>${productList(related, lang, base)}</section>` : '',
  ].join('');
  const currency = (settings?.commerce as { currency?: string } | undefined)?.currency || 'SAR';
  const ld: Record<string, unknown>[] =
    p.dataSource === 'demo'
      ? []
      : [
          {
            '@type': 'Product',
            '@id': `${url}#product`,
            name,
            url,
            sku: p.sku,
            ...(p.model ? { mpn: p.model } : {}),
            ...(p.gtin ? { gtin: p.gtin } : {}),
            brand: { '@type': 'Brand', name: 'CELIBERY' },
            description: clip(long || short || desc, 5000),
            // No `category`: Google reports our own category names as invalid; the breadcrumb names it.
            ...(L(p.attributes?.color?.name, lang) ? { color: L(p.attributes?.color?.name, lang) } : {}),
            image: images.map((u) => abs(u, base)).filter(Boolean),
            ...(specs.length ? { additionalProperty: specs.map((s) => ({ '@type': 'PropertyValue', name: L(s.label, lang), value: L(s.value, lang) })) } : {}),
            offers: {
              '@type': 'Offer',
              url,
              priceCurrency: currency,
              price: (p.price / 100).toFixed(2),
              // A real "was" price (compare-at) is shown to shoppers as a strikethrough price.
              ...(p.compareAtPrice && p.compareAtPrice > p.price
                ? { priceSpecification: { '@type': 'UnitPriceSpecification', priceType: 'https://schema.org/StrikethroughPrice', price: (p.compareAtPrice / 100).toFixed(2), priceCurrency: currency } }
                : {}),
              availability: p.available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
              itemCondition: 'https://schema.org/NewCondition',
              seller: { '@id': `${base}/#organization` },
              areaServed: 'SA',
              ...offerPolicyLd(settings, p.price, currency),
            },
            ...(settings?.reviews?.enabled && p.reviews?.count
              ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: p.reviews.average, reviewCount: p.reviews.count, bestRating: 5, worstRating: 1 } }
              : {}),
          },
          ...(faqs.length ? [{ '@type': 'FAQPage', mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }] : []),
        ];
  return {
    status: 200,
    kind: 'product',
    title: L(p.seo?.title, lang) || seoCopy.productTitle(lang, name),
    description: clip(desc),
    h1: name,
    // Sample (demo) products are not real offers: viewable, never indexed.
    noindex: p.dataSource === 'demo',
    body,
    image: images[0],
    ogType: 'product',
    crumbs: [
      { name: t.shop, path: '/shop' },
      ...(cat?.slug ? [{ name: L(cat.name, lang), path: `/c/${cat.slug}` }] : []),
      { name, path: `/p/${slug}` },
    ],
    ld,
  };
}

async function bundlesPage(c: Ctx): Promise<Built> {
  const { lang, base } = c;
  const t = T[lang];
  // The storefront's /bundles page is the "bundles" collection (falls back to bundle products).
  const col = await catalog.collectionWithProducts('bundles').catch(() => null);
  const items = col?.products?.length ? (col.products as unknown as ListProduct[]) : await activeProducts({ isBundle: true });
  return {
    status: 200,
    kind: 'list',
    title: t.bundles,
    description: clip(`${t.bundlesDesc} ${seoCopy.collectionDescription(lang, t.bundles, items.length)}`),
    h1: t.bundles,
    noindex: items.length === 0, // an empty list is a thin page
    body: `<p>${esc(t.bundlesDesc)}</p>${productList(items, lang, base, 4)}`,
    image: items[0]?.images?.[0]?.url,
    crumbs: [{ name: t.bundles, path: '/bundles' }],
    ld: [{ '@type': 'CollectionPage', name: t.bundles, url: `${base}/${lang}/bundles`, mainEntity: itemListLd(items, lang, base, t.bundles) }],
  };
}

async function faqPage(c: Ctx): Promise<Built> {
  const { lang } = c;
  const t = T[lang];
  const faq = await publicFaqPage().catch(() => null);
  const items = (faq?.items ?? []).filter((f) => L(f.question, lang) && L(f.answer, lang));
  const title = L(faq?.settings?.title as Loc, lang) || t.faqTitle;
  // Linked from every footer: before anything is published it is a real (noindex) page, not a 404.
  if (!items.length) {
    return {
      status: 200,
      title,
      description: '',
      h1: title,
      noindex: true,
      body: `<ul><li><a href="${c.base}/${lang}/support">${esc(t.support)}</a></li><li><a href="${c.base}/${lang}/contact">${esc(t.contact)}</a></li></ul>`,
    };
  }
  const sub = L(faq?.settings?.subtitle as Loc, lang);
  return {
    status: 200,
    title,
    description: clip(sub || (lang === 'ar' ? 'إجابات عن الطلب والتوصيل داخل المملكة العربية السعودية وطرق الدفع والضمان والإرجاع وتتبع الطلب لدى متجر سيليبري.' : 'Answers about ordering, delivery in Saudi Arabia, payment methods, warranty, returns and order tracking at the CELIBERY store.')),
    h1: title,
    body: `${sub ? `<p>${esc(sub)}</p>` : ''}${items.map((f) => `<section><h2>${esc(L(f.question, lang))}</h2>${paras(L(f.answer, lang))}</section>`).join('')}`,
    crumbs: [{ name: title, path: '/faq' }],
    ld: [{ '@type': 'FAQPage', mainEntity: items.map((f) => ({ '@type': 'Question', name: L(f.question, lang), acceptedAnswer: { '@type': 'Answer', text: plain(L(f.answer, lang)) } })) }],
  };
}

async function contentPage(c: Ctx, slug: string): Promise<Built | null> {
  const { lang } = c;
  // Same rule as the app: every saved policy is shown; one not yet approved is noindex (and not in the sitemap).
  const page = await Page.findOne({ slug }).lean();
  if (!page) return null;
  const approved = (page as { status?: string }).status === 'approved';
  const title = L(page.title as Loc, lang) || slug;
  const text = renderPolicyText(L((page as { body?: Loc }).body, lang), await policyVars(lang));
  const modified = (page as { updatedAt?: Date }).updatedAt;
  const summary = plain(text.split(/\n\s*\n/)[0] ?? '');
  return { status: 200, noindex: !approved, title, description: clip(summary || text || title), h1: title, body: policyHtml(text, c.base), crumbs: [{ name: title, path: `/page/${slug}` }], ld: [{ '@type': 'WebPage', name: title, ...(modified ? { dateModified: new Date(modified).toISOString() } : {}) }] };
}

async function campaignPage(c: Ctx, slug: string): Promise<Built | null> {
  const { lang, base } = c;
  let camp: Awaited<ReturnType<typeof catalog.getCampaign>>;
  try {
    camp = await catalog.getCampaign(slug);
  } catch {
    return null;
  }
  const title = L(camp.title as Loc, lang) || slug;
  const text = L((camp as { description?: Loc }).description, lang) || L((camp as { subtitle?: Loc }).subtitle, lang);
  const items = (camp.products ?? []) as ListProduct[];
  return {
    status: 200,
    kind: 'list',
    title,
    description: clip(text || seoCopy.collectionDescription(lang, title, items.length)),
    h1: title,
    body: `${paras(text)}${productList(items, lang, base, 4)}`,
    image: (camp as { heroImageUrl?: string }).heroImageUrl || items[0]?.images?.[0]?.url,
    crumbs: [{ name: title, path: `/campaign/${slug}` }],
    ld: [{ '@type': 'CollectionPage', name: title, url: `${base}/${lang}/campaign/${slug}`, mainEntity: itemListLd(items, lang, base, title) }],
  };
}

async function collectionPage(c: Ctx, slug: string): Promise<Built | null> {
  const { lang, base } = c;
  let col: Awaited<ReturnType<typeof catalog.collectionWithProducts>>;
  try {
    col = await catalog.collectionWithProducts(slug);
  } catch {
    return null;
  }
  const title = L((col as { title?: Loc; name?: Loc }).title ?? (col as { name?: Loc }).name, lang) || slug;
  const text = L((col as { description?: Loc }).description, lang);
  const items = (col.products ?? []) as unknown as ListProduct[];
  return {
    status: 200,
    kind: 'list',
    title,
    // /collection/bundles shows the same list as /bundles (the indexed address); empty lists are thin.
    noindex: slug === 'bundles' || items.length === 0,
    description: clip(text || seoCopy.collectionDescription(lang, title, items.length)),
    h1: title,
    body: `${paras(text)}${productList(items, lang, base, 4)}`,
    image: (col as { image?: { url?: string } }).image?.url || items[0]?.images?.[0]?.url,
    crumbs: [{ name: title, path: `/collection/${slug}` }],
    ld: [{ '@type': 'CollectionPage', name: title, url: `${base}/${lang}/collection/${slug}`, mainEntity: itemListLd(items, lang, base, title) }],
  };
}

function infoPage(c: Ctx, kind: 'about' | 'contact' | 'support'): Built {
  const { lang, base, settings } = c;
  const t = T[lang];
  const b = settings?.business;
  const contact = [
    b?.email ? `<li>${esc(t.email)}: <a href="mailto:${esc(b.email)}">${esc(b.email)}</a></li>` : '',
    b?.phone ? `<li>${esc(t.phone)}: <a href="tel:${esc(b.phone)}">${esc(b.phone)}</a></li>` : '',
    b?.whatsappNumber ? `<li>${esc(t.whatsapp)}: <a href="https://wa.me/${esc(String(b.whatsappNumber).replace(/\D/g, ''))}">+${esc(String(b.whatsappNumber).replace(/^\+/, ''))}</a></li>` : '',
  ].join('');
  const story = L((settings?.homepage as { brandStory?: Loc } | undefined)?.brandStory, lang) || L(b?.description as Loc, lang) || t.story;
  const title = kind === 'about' ? t.about : kind === 'contact' ? t.contact : t.supportTitle;
  const facts = kind === 'support' ? null : infoFacts(lang, kind, settings?.commerce as InfoCommerce);
  const offer =
    !facts
      ? ''
      : kind === 'about'
      ? `<section><h2>${esc(facts.heading)}</h2><ul>${c.categories.map((x) => `<li><a href="${base}/${lang}/c/${esc(x.slug)}">${esc(L(x.name as Loc, lang))}</a></li>`).join('')}</ul><ul>${facts.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>`
      : `<section><h2>${esc(facts.heading)}</h2><ul>${facts.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>`;
  const topics =
    kind === 'support'
      ? supportTopics(lang, settings?.commerce as InfoCommerce)
          .map((x) => `<section><h2>${esc(x.title)}</h2><p>${esc(x.text)}</p><p><a href="${base}/${lang}${x.path}">${esc(x.link)}</a></p></section>`)
          .join('')
      : '';
  // The same content people see on these pages (client CustomerInfo.tsx): text, contacts, help links.
  const body = [
    kind === 'about' ? paras(story) : `<p>${esc(kind === 'contact' ? t.contactIntro : t.supportIntro)}</p>${contact ? `<ul>${contact}</ul>` : ''}`,
    offer,
    topics,
    `<ul><li><a href="${base}/${lang}/faq">${esc(t.faqTitle)}</a></li><li><a href="${base}/${lang}/track">${esc(t.track)}</a></li><li><a href="${base}/${lang}/contact">${esc(t.contact)}</a></li></ul>`,
  ].join('');
  return { status: 200, title: kind === 'support' ? title : infoTitle(lang, kind), fullTitle: kind !== 'support', description: clip(kind === 'about' ? story : kind === 'contact' ? t.contactDesc : t.supportDesc), h1: title, body, crumbs: [{ name: title, path: `/${kind}` }], ld: [{ '@type': kind === 'about' ? 'AboutPage' : kind === 'contact' ? 'ContactPage' : 'WebPage', name: title }] };
}

type BlogCard = { slug: string; title?: Loc; excerpt?: Loc; coverImage?: { url?: string } | null; publishedAt?: Date | string | null; updatedAt?: Date | string | null };
const dateText = (d: Date | string | null | undefined, lang: Lang) =>
  d ? new Date(d).toLocaleDateString(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB', { year: 'numeric', month: 'long', day: 'numeric' }) : '';

async function blogListPage(c: Ctx): Promise<Built> {
  const { lang, base } = c;
  const t = T[lang];
  const { items } = await listPublishedPosts(1, 48);
  const posts = items as unknown as BlogCard[];
  const body = posts.length
    ? `<p>${esc(t.blogDesc)}</p><ul class="seo-posts">${posts
        .map(
          (p) =>
            `<li><article><h2><a href="${base}/${lang}/blog/${esc(p.slug)}">${esc(L(p.title, lang))}</a></h2>${p.publishedAt ? `<time datetime="${new Date(p.publishedAt).toISOString()}">${esc(dateText(p.publishedAt, lang))}</time>` : ''}${L(p.excerpt, lang) ? `<p>${esc(L(p.excerpt, lang))}</p>` : ''}</article></li>`,
        )
        .join('')}</ul>`
    : `<p>${esc(t.blogDesc)}</p>`;
  return {
    status: 200,
    title: t.blogTitle,
    description: clip(t.blogDesc),
    h1: t.blogTitle,
    body,
    crumbs: [{ name: t.blog, path: '/blog' }],
    ld: [
      {
        '@type': 'Blog',
        name: t.blogTitle,
        url: `${base}/${lang}/blog`,
        inLanguage: lang === 'ar' ? 'ar-SA' : 'en-SA',
        publisher: { '@id': `${base}/#organization` },
        blogPost: posts.slice(0, 48).map((p) => ({ '@type': 'BlogPosting', headline: L(p.title, lang), url: `${base}/${lang}/blog/${p.slug}`, ...(p.publishedAt ? { datePublished: new Date(p.publishedAt).toISOString() } : {}) })),
      },
    ],
  };
}

async function blogPostPage(c: Ctx, slug: string): Promise<Built | null> {
  const { lang, base } = c;
  const t = T[lang];
  let post: Awaited<ReturnType<typeof getPublishedPost>>;
  try {
    post = await getPublishedPost(slug);
  } catch {
    return null;
  }
  const p = post as unknown as BlogCard & { body?: Loc; author?: string; tags?: string[]; seo?: { title?: Loc; description?: Loc }; products?: ListProduct[]; more?: BlogCard[]; coverImage?: { url?: string; alt?: Loc } };
  const title = L(p.title, lang);
  const excerpt = L(p.excerpt, lang);
  const bodyText = L(p.body, lang);
  const url = `${base}/${lang}/blog/${slug}`;
  const cover = p.coverImage?.url || '';
  const body = [
    p.publishedAt ? `<p><time datetime="${new Date(p.publishedAt).toISOString()}">${esc(dateText(p.publishedAt, lang))}</time> · ${esc(p.author || 'CELIBERY')}</p>` : '',
    // The products first: the reader came to buy; the guide follows.
    p.products?.length ? `<section><h2>${esc(t.productsInArticle)}</h2>${productList(p.products, lang, base)}</section>` : '',
    cover ? `<img src="${esc(cover)}" alt="${esc(L(p.coverImage?.alt, lang) || title)}" width="1600" height="900">` : '',
    excerpt ? `<p><strong>${esc(excerpt)}</strong></p>` : '',
    `<article>${richHtml(bodyText, base)}</article>`,
    p.more?.length ? `<section><h2>${esc(t.moreArticles)}</h2><ul>${p.more.map((m) => `<li><a href="${base}/${lang}/blog/${esc(m.slug)}">${esc(L(m.title, lang))}</a></li>`).join('')}</ul></section>` : '',
    `<p><a href="${base}/${lang}/blog">${esc(t.blogTitle)}</a></p>`,
  ].join('');
  return {
    status: 200,
    title: L(p.seo?.title, lang) || title,
    description: clip(L(p.seo?.description, lang) || excerpt || bodyText),
    h1: title,
    body,
    image: cover || p.products?.[0]?.images?.[0]?.url,
    crumbs: [
      { name: t.blog, path: '/blog' },
      { name: title, path: `/blog/${slug}` },
    ],
    ld: [
      {
        '@type': 'BlogPosting',
        '@id': `${url}#article`,
        headline: title.slice(0, 110),
        ...(excerpt ? { description: excerpt } : {}),
        url,
        mainEntityOfPage: url,
        inLanguage: lang === 'ar' ? 'ar-SA' : 'en-SA',
        ...(cover ? { image: [abs(cover, base)] } : {}),
        ...(p.publishedAt ? { datePublished: new Date(p.publishedAt).toISOString() } : {}),
        ...(p.updatedAt ? { dateModified: new Date(p.updatedAt).toISOString() } : {}),
        author: { '@type': 'Organization', name: p.author || 'CELIBERY', url: `${base}/${lang}` },
        publisher: { '@id': `${base}/#organization` },
        ...(p.tags?.length ? { keywords: p.tags.join(', ') } : {}),
        // Thing, not Product: Google rejects a Product without a price; the full one is on its own page.
        ...(p.products?.length ? { mentions: p.products.map((x) => ({ '@type': 'Thing', name: L(x.name, lang), url: `${base}/${lang}/p/${x.slug}` })) } : {}),
      },
    ],
  };
}

/** Builds the page for a storefront path (without the /ar or /en prefix). */
export async function buildPage(lang: Lang, rest: string, base: string): Promise<Built> {
  const [settings, categories] = await Promise.all([getSettings(), catalog.listCategories()]);
  const c: Ctx = { lang, base, settings, categories };
  const parts = rest.split('/').filter(Boolean);
  const [a, b] = parts;
  let page: Built | null = null;
  if (!a) page = await homePage(c);
  else if (PRIVATE_PATH.test(rest)) page = { status: 200, title: T[lang].brand, fullTitle: true, description: '', body: '', noindex: true, shell: true };
  else if (parts.length === 1 && a === 'shop') page = await shopPage(c);
  else if (parts.length === 1 && a === 'bundles') page = await bundlesPage(c);
  else if (parts.length === 1 && a === 'faq') page = await faqPage(c);
  else if (parts.length === 1 && a === 'blog') page = await blogListPage(c);
  else if (parts.length === 1 && (a === 'about' || a === 'contact' || a === 'support')) page = infoPage(c, a);
  else if (parts.length === 2 && /^[a-z0-9-]{1,100}$/.test(b)) {
    if (a === 'c') page = await categoryPage(c, b);
    else if (a === 'p') page = await productPage(c, b);
    else if (a === 'page') page = await contentPage(c, b);
    else if (a === 'campaign') page = await campaignPage(c, b);
    else if (a === 'collection') page = await collectionPage(c, b);
    else if (a === 'blog') page = await blogPostPage(c, b);
  }
  if (page) {
    // Every indexable page carries the store entity, so @id references (seller, publisher) resolve.
    if (page.status === 200 && !page.noindex) {
      const site = websiteLd(lang, base, L(settings?.business?.name as Loc, lang) || 'CELIBERY International');
      const has = (id: string) => (page!.ld ?? []).some((n) => n['@id'] === id);
      page.ld = [organizationLd(settings, lang, base), ...(has(`${base}/#website`) ? [] : [site]), ...(page.ld ?? [])];
    }
    return page;
  }
  const t = T[lang];
  return { status: 404, title: t.notFound, description: t.notFoundText, h1: t.notFound, body: `<p>${esc(t.notFoundText)}</p>`, noindex: true };
}

// ---- HTML ------------------------------------------------------------------------------------

function chrome(c: { lang: Lang; base: string; categories: Ctx['categories']; logo?: string }, pages: { slug: string; title: Loc }[], rest: string) {
  const { lang, base } = c;
  const t = T[lang];
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  // The storefront's own header classes: the bar looks the same before and after the app starts.
  const logo = c.logo
    ? `<span class="logo logo--brand logo--upload"><img src="${esc(trimmedLogo(c.logo))}" alt="${esc(t.brand)}"></span>`
    : `<span class="logo logo--brand"><img src="/brand/celibery-logo-480.webp" srcset="/brand/celibery-logo-480.webp 480w, /brand/celibery-logo-960.webp 960w" sizes="(min-width: 960px) 160px, 128px" width="480" height="107" alt="${esc(t.brand)}"></span>`;
  // Products first: the header links the shop and its categories; guides are in the footer.
  const header = `<header class="header ssr-head"><div class="container header__bar"><a class="header__brand" href="${base}/${lang}">${logo}</a><nav class="ssr-nav" aria-label="${esc(t.categories)}"><ul><li><a href="${base}/${lang}/shop">${esc(t.shop)}</a></li>${c.categories.map((x) => `<li><a href="${base}/${lang}/c/${esc(x.slug)}">${esc(L(x.name as Loc, lang))}</a></li>`).join('')}</ul></nav><a href="${base}/${other}${rest}" hreflang="${other}" lang="${other}">${esc(t.other)}</a></div></header>`;
  const footer = `<footer class="ssr-foot"><nav aria-label="${esc(t.policies)}"><ul><li><a href="${base}/${lang}/about">${esc(t.about)}</a></li><li><a href="${base}/${lang}/blog">${esc(t.blog)}</a></li><li><a href="${base}/${lang}/faq">${esc(t.faq)}</a></li><li><a href="${base}/${lang}/support">${esc(t.support)}</a></li><li><a href="${base}/${lang}/contact">${esc(t.contact)}</a></li><li><a href="${base}/${lang}/track">${esc(t.track)}</a></li>${pages.map((p) => `<li><a href="${base}/${lang}/page/${esc(p.slug)}">${esc(L(p.title, lang) || p.slug)}</a></li>`).join('')}</ul></nav><p>© ${new Date().getFullYear()} CELIBERY International</p></footer>`;
  return { header, footer };
}

const breadcrumbHtml = (crumbs: Crumb[], lang: Lang, base: string) =>
  `<nav class="ssr-crumbs" aria-label="breadcrumb"><ol><li><a href="${base}/${lang}">${esc(T[lang].home)}</a></li>${crumbs.map((x) => `<li><a href="${base}/${lang}${x.path}">${esc(x.name)}</a></li>`).join('')}</ol></nav>`;

const breadcrumbLd = (crumbs: Crumb[], lang: Lang, base: string) => ({
  '@type': 'BreadcrumbList',
  itemListElement: [{ name: T[lang].home, path: '' }, ...crumbs].map((x, i) => ({ '@type': 'ListItem', position: i + 1, name: x.name, item: `${base}/${lang}${x.path}` })),
});

const ldScript = (data: unknown, id: string) => `<script type="application/ld+json" id="${id}" data-ssr="1">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

/** Listing pages whose ?page=N is its own page (self-canonical); every other parameter is dropped. */
export const LISTING_PATH = /^\/(shop|bundles|c\/[^/]+|collection\/[^/]+|campaign\/[^/]+)$/;
export function pageQuery(rest: string, page: unknown): string {
  const n = typeof page === 'string' && /^\d{1,4}$/.test(page) ? Number(page) : 1;
  return n > 1 && LISTING_PATH.test(rest) ? `?page=${n}` : '';
}

export function renderHtml(template: string, page: Built, opts: { lang: Lang; rest: string; base: string; header: string; footer: string; query?: string; data?: string }) {
  const { lang, base } = opts;
  const rest = `${opts.rest}${opts.query ?? ''}`;
  const url = `${base}/${lang}${rest}`;
  const fullTitle = page.title ? (page.fullTitle ? page.title : `${page.title}${TITLE_SUFFIX}`) : 'CELIBERY International';
  // Pages without their own picture share the logo, so links never preview as a blank card.
  const img = abs(page.image, base) || (page.status === 200 ? `${base}/brand/celibery-logo-480.png` : '');
  const head = [
    `<title>${esc(fullTitle)}</title>`,
    page.description ? `<meta name="description" content="${esc(page.description)}">` : '',
    page.noindex ? '<meta name="robots" content="noindex, follow">' : '',
    page.status === 200 && !page.noindex ? `<link rel="canonical" href="${esc(url)}">` : '',
    ...(page.status === 200 && !page.noindex
      ? [
          `<link rel="alternate" hreflang="ar-SA" href="${esc(`${base}/ar${rest}`)}">`,
          `<link rel="alternate" hreflang="en-SA" href="${esc(`${base}/en${rest}`)}">`,
          `<link rel="alternate" hreflang="x-default" href="${esc(`${base}/ar${rest}`)}">`,
        ]
      : []),
    '<meta property="og:site_name" content="CELIBERY International">',
    `<meta property="og:title" content="${esc(fullTitle)}">`,
    `<meta property="og:type" content="${page.ogType ?? 'website'}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:locale" content="${lang === 'ar' ? 'ar_SA' : 'en_SA'}">`,
    `<meta property="og:locale:alternate" content="${lang === 'ar' ? 'en_SA' : 'ar_SA'}">`,
    page.description ? `<meta property="og:description" content="${esc(page.description)}">` : '',
    img ? `<meta property="og:image" content="${esc(img)}">` : '',
    img ? `<meta property="og:image:alt" content="${esc(page.h1 || page.title)}">` : '',
    `<meta name="twitter:card" content="${page.image ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${esc(fullTitle)}">`,
    page.description ? `<meta name="twitter:description" content="${esc(page.description)}">` : '',
  ];
  const graph = [...(page.ld ?? []), ...(page.crumbs?.length ? [breadcrumbLd(page.crumbs, lang, base)] : [])];
  if (graph.length && page.status === 200) head.push(ldScript({ '@context': 'https://schema.org', '@graph': graph }, 'celibery-ssr-ld'));
  const h1 = page.h1 ? `<h1>${esc(page.h1)}</h1>` : '';
  const crumbs = page.crumbs?.length ? breadcrumbHtml(page.crumbs, lang, base) : '';
  const main = `<main class="ssr-main ssr-main--${page.kind ?? 'text'}">${page.hero && h1 ? page.hero(h1) : ''}<div class="container">${crumbs}${page.hero && h1 ? '' : h1}${page.body}</div></main>`;
  // Replacements are functions: "$" in stored text must never be read as a replacement pattern.
  let html = template
    .replace(/<html[^>]*>/i, () => `<html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}">`)
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+name="description"[^>]*>/i, '');
  html = html.replace(/<\/head>/i, () => `${[...head, page.headTags].filter(Boolean).join('\n')}\n</head>`);
  if (opts.data) html = html.replace(/<\/body>/i, () => `${opts.data}\n</body>`);
  if (page.shell) return html; // the app draws it; the page's <noscript> note stays
  html = html.replace(/<noscript>[^<]*<\/noscript>/i, ''); // the content below is readable without JavaScript
  html = html.replace(/<div id="root"><\/div>/i, () => `<div id="root">${opts.header}${main}${opts.footer}</div>`);
  return html;
}

// ---- template and Express handler ------------------------------------------------------------

const FALLBACK_TEMPLATE = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div></body></html>';
let cachedTemplate: { html: string; at: number; dir?: string } | null = null;

async function loadTemplate(clientDir?: string): Promise<string> {
  if (cachedTemplate && cachedTemplate.dir === clientDir && Date.now() - cachedTemplate.at < 5 * 60_000) return cachedTemplate.html;
  let html = '';
  try {
    if (clientDir) html = fs.readFileSync(path.join(clientDir, 'index.html'), 'utf8');
    else {
      // Vercel: index.html is a static file on the CDN (not in the function bundle).
      const r = await fetch(`${env.PUBLIC_SITE_URL.replace(/\/$/, '')}/index.html`, { headers: { 'user-agent': 'celibery-prerender' }, signal: AbortSignal.timeout(3000) });
      if (r.ok) html = await r.text();
    }
  } catch {
    /* fall back below */
  }
  if (!html.includes('<div id="root"></div>')) html = FALLBACK_TEMPLATE;
  cachedTemplate = { html, at: Date.now(), dir: clientDir };
  return html;
}

/** Longest a person waits for a page nobody has opened since the last change; the app page follows after that. */
const PEOPLE_MAX_MS = 4000;

/**
 * GET /, /ar…, /en…. On a single server everybody gets the rendered page; on Vercel only crawlers are
 * routed here (vercel.json `has` user-agent rule). Without a storefront build (API-only servers) people
 * fall through.
 */
export function prerender(clientDir?: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const bot = Boolean(process.env.VERCEL) || isBot(req.get('user-agent'));
    if (!bot && !clientDir) return next();
    let m = /^\/(ar|en)(\/.*)?$/.exec(req.path);
    if (!m) {
      if (req.path !== '/' && req.path !== '') return next();
      if (bot) return res.redirect(301, '/ar');
      // People: the Arabic homepage at once (its canonical is /ar). The app then opens the visitor's
      // saved language, and client/public/theme-init.js sends English readers to /en before anything shows.
      m = ['/ar', 'ar'] as unknown as RegExpExecArray;
    }
    const lang = m[1] as Lang;
    const rest = (m[2] ?? '').replace(/\/+$/, '');
    const base = env.PUBLIC_SITE_URL.replace(/\/$/, '');
    try {
      // Database not connected: never make a crawler (or anyone) wait — serve the plain storefront.
      if (!databaseReady()) throw new Error('database not ready');
      const query = pageQuery(rest, req.query.page);
      const render = async () => {
        const [template, page, pages, categories, settings, data] = await Promise.all([
          loadTemplate(clientDir),
          buildPage(lang, rest, base),
          Page.find({ status: 'approved' }).select('slug title').sort({ slug: 1 }).lean(),
          catalog.listCategories(),
          getSettings(),
          clientDir ? pageDataTag(lang, rest) : '',
        ]);
        if (clientDir && template === FALLBACK_TEMPLATE) throw new Error('no storefront build');
        const { header, footer } = chrome({ lang, base, categories, logo: (settings?.brand as { logoUrl?: string } | undefined)?.logoUrl }, pages as unknown as { slug: string; title: Loc }[], rest);
        const bing = (settings?.tracking as { bingVerification?: string } | undefined)?.bingVerification;
        if (bing) page.headTags = `${page.headTags ?? ''}<meta name="msvalidate.01" content="${esc(bing)}">`;
        return { status: page.status, noindex: Boolean(page.noindex), keep: page.status === 200 && !page.shell, html: renderHtml(template, page, { lang, rest, base, header, footer, query, data }) };
      };
      // Rendered pages are kept in the public cache, which every admin change clears, so Googlebot gets
      // the same page in a fraction of the time (measured 23 Dec 2026: 0.7-1.3 s to first byte for
      // crawlers vs 0.5 s for people). Only found public pages are kept: any mistyped address or order
      // number would otherwise take a cache slot.
      let page: Awaited<ReturnType<typeof render>>;
      try {
        const ready = cached(`prerender:${lang}:${rest}:${query}`, async () => {
          const out = await render();
          if (!out.keep) throw new NotCached(out);
          return out;
        });
        if (bot) page = await ready;
        else {
          let timer: NodeJS.Timeout | undefined;
          const late = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('render took too long')), PEOPLE_MAX_MS);
          });
          page = await Promise.race([ready, late]).finally(() => clearTimeout(timer));
        }
      } catch (e) {
        if (!(e instanceof NotCached)) throw e;
        page = e.page;
      }
      const html = page.html;
      res.status(page.status);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      // Single server: always revalidated, so a deploy or an admin change shows at once and no shared cache
      // keeps a page that names bundles a new deploy removed. (The render itself comes from memory.)
      if (!process.env.VERCEL) res.setHeader('Cache-Control', 'no-cache');
      else res.setHeader('Cache-Control', page.status === 200 ? 'public, max-age=0, s-maxage=600, stale-while-revalidate=86400' : 'public, max-age=0, s-maxage=60');
      res.setHeader('X-Robots-Tag', page.noindex || page.status !== 200 ? 'noindex, follow' : 'index, follow, max-image-preview:large, max-snippet:-1');
      return res.send(html);
    } catch (e) {
      logger.warn('Prerender failed; serving the plain storefront', { path: req.path, err: e instanceof Error ? e.message : String(e) });
      if (!process.env.VERCEL) return next();
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(await loadTemplate(clientDir));
    }
  };
}

/** A rendered page that must not be cached (not found, gone): carried out of `cached()` to be sent as is. */
class NotCached extends Error {
  constructor(readonly page: { status: number; noindex: boolean; keep: boolean; html: string }) {
    super('not cached');
  }
}

/** Test hook. */
export const _resetTemplateCache = () => {
  cachedTemplate = null;
};

