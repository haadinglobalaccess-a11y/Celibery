export type Lang = 'ar' | 'en';
export type Localized = { ar: string; en: string };
export type ImageVariant = { width: number; url: string };
/** Plain URL images (older records) have only url/alt; uploaded images add responsive variants. */
export type Image = { url: string; alt?: Localized; mediaId?: string | null; variants?: ImageVariant[]; width?: number | null; height?: number | null };

export type Category = {
  _id: string;
  slug: string;
  name: Localized;
  description?: Localized;
  guide?: Localized;
  faqs?: { question: Localized; answer: Localized }[];
  image?: Image;
  filters: string[];
  productCount?: number;
  seo?: { title?: Localized; description?: Localized };
};

export type ProductCardData = {
  _id: string;
  slug: string;
  sku: string;
  model?: string;
  /** Product series (Q16) — CELIBERY's own series names, entered in Admin → Products */
  series?: string;
  name: Localized;
  shortDescription?: Localized;
  images: Image[];
  price: number;
  compareAtPrice: number | null;
  discountPercent: number;
  available: boolean;
  lowStock: boolean;
  featured?: boolean;
  isBundle?: boolean;
  dataSource?: 'client' | 'demo';
  category?: string | { _id: string; slug: string; name: Localized };
  attributes?: { capacityMah?: number; powerW?: number; connectors?: string[]; color?: { key: string; name: Localized; hex?: string } };
};

/** One row of a category's comparison table (server catalog.service.ts → compareRows). */
export type CompareRow = { slug: string; name: Localized; price: number; available: boolean; capacityMah: number | null; powerW: number | null; connectors: string[]; ports: Localized | null; weight: Localized | null; flight: 'cabin' | 'approval' | 'no' | null };

export type Guide = { slug: string; title: Localized; excerpt?: Localized };

export type ProductDetail = ProductCardData & {
  /** Published buying guides that recommend this product. */
  guides?: Guide[];
  description: Localized;
  specs: { label: Localized; value: Localized }[];
  gtin?: string;
  warrantyMonths: number;
  related: ProductCardData[];
  bundles: ProductCardData[];
  bundleContents: { quantity: number; product: { _id: string; slug: string; name: Localized; images: Image[]; model?: string } | null }[];
  reviews: { average: number; count: number; distribution?: Record<'1' | '2' | '3' | '4' | '5', number> } | null;
  /** Bundles with contents: combined value of the items and the saving (SAR halalas). */
  bundle?: { value: number | null; savings: number; availableFrom: string | null; availableUntil: string | null } | null;
  /** Best automatic offer that can apply to this product (checkout decides the final discount). */
  offer?: { title: Localized; type: 'percent' | 'fixed'; value: number; minOrderTotal: number; endsAt: string | null; eligibility: 'all' | 'signed_in' | 'new_customers' } | null;
  delivery: { free: boolean; fee: number; courier: string; estimate: Localized };
  seo?: { title?: Localized; description?: Localized };
  /** Packaging photos (box, contents), shown after the product photos. */
  packagingImages?: Image[];
  /** Product videos for the gallery (Admin → Products → Videos). */
  videos?: ProductVideo[];
  /** Where the videos sit in the gallery: right after the main photo, or after all product photos. */
  videoPlacement?: 'after_main' | 'after_photos';
};

/** A product video as the gallery plays it: an official player (iframe) or a file for <video>. */
export type ProductVideo = { provider: 'youtube' | 'vimeo' | 'facebook' | 'file'; embedUrl?: string; fileUrl?: string; poster: string; title: Localized };

/** One product-page trust benefit (Admin → Website content → Product page trust). */
export type TrustItem = { icon: 'shield' | 'return' | 'truck' | 'support'; title: Localized; description?: Localized; link?: string; visible?: boolean };

export type Facets = {
  price?: { min: number; max: number } | null;
  capacity?: { value: number; count: number }[];
  power?: { value: number; count: number }[];
  connector?: { value: string; count: number }[];
  color?: { value: string; name: Localized; hex?: string; count: number }[];
  availability?: boolean;
};

export type Banner = {
  description?: Localized;
  durationSec?: number;
  videoDurationSec?: number;
  videoFallbackSec?: number;
  sortOrder?: number;
  _id: string;
  placement: string;
  title: Localized;
  subtitle: Localized;
  ctaLabel: Localized;
  link: string;
  imageUrl: Localized;
  mobileImageUrl?: Localized;
  /** Optional video (uploaded file, .mp4/.webm link, YouTube or Vimeo) shown instead of the image. */
  videoUrl?: string;
  mobileVideoUrl?: string;
  posterUrl?: string;
  theme: 'dark' | 'light';
};

export type Collection = { _id: string; slug: string; kind: string; title: Localized; description?: Localized; image?: Image; products: ProductCardData[] };

export type Campaign = {
  _id: string;
  slug: string;
  kind: string;
  title: Localized;
  description: Localized;
  heroImageUrl: string;
  heroMobileImageUrl?: string;
  heroVideoUrl?: string;
  accentColor?: string;
  discountCode?: string;
  products?: ProductCardData[];
};

export type HomeData = {
  hero: {
    sortOrder?: number;
    durationSec?: number;
    videoDurationSec?: number;
    videoFallbackSec?: number;
    description?: Localized;
    enabled?: boolean;
    videoUrl: string;
    posterUrl: string;
    mobileVideoUrl?: string;
    mobilePosterUrl?: string;
    title: Localized;
    subtitle: Localized;
    ctaLabel?: Localized;
    ctaLink?: string;
    banners: Banner[];
  };
  lifestyleBanners: Banner[];
  promoBanners: Banner[];
  categories: Category[];
  categoryProducts: { categoryId: string; items: ProductCardData[] }[];
  featured: ProductCardData[];
  /** Products the Admin selected for the Flagship section (in Admin order). Never Featured/Best Sellers by default. */
  flagship?: ProductCardData[];
  bestSellers: { source: 'orders' | 'curated' | 'none'; items: ProductCardData[] };
  collections: Collection[];
  campaigns: Campaign[];
  brandStory: { text: Localized; imageUrl: string };
  newsletterEnabled: boolean;
  /** Lifestyle scenes section: title, on/off and its tabs (active "scene" banners in Admin order). */
  scenes?: { enabled: boolean; title: Localized; items: Banner[] };
  /** Admin → Website → FAQ management (published, homepage-selected questions). */
  faq?: HomeFaq;
};

export type FaqTranslationPolicy = 'hide' | 'fallback';
export type PublicFaq = { id: string; question: Localized; answer: Localized; categoryId: string | null; featured: boolean };
export type PublicFaqCategory = { id: string; slug: string; name: Localized };
export type HomeFaq = {
  enabled: boolean;
  title?: Localized;
  subtitle?: Localized;
  showCategoryFilters?: boolean;
  missingTranslation?: FaqTranslationPolicy;
  allowMultipleOpen?: boolean;
  categories: PublicFaqCategory[];
  items: PublicFaq[];
};
export type FaqPageData = {
  settings: { title: Localized; subtitle: Localized; missingTranslation: FaqTranslationPolicy; allowMultipleOpen: boolean };
  categories: PublicFaqCategory[];
  items: PublicFaq[];
};

export type PublicSettings = {
  productTrust?: TrustItem[];
  business: {
    name: Localized;
    legalName: Localized;
    address: Localized;
    crNumber: string;
    vatNumber: string;
    sbcVerified: boolean;
    sbcVerificationUrl: string;
    sbcBadgeImageUrl: string;
    email: string;
    phone: string;
    whatsappNumber: string;
    supportHours: Localized;
    social: Record<string, string>;
  };
  brand: { accentColor: string; logoUrl: string; logoDarkUrl: string };
  commerce: {
    currency: string;
    vatRatePercent: number;
    freeDelivery: boolean;
    deliveryFee: number;
    freeDeliveryThreshold?: number | null;
    shippingAvailable?: boolean;
    courierName: string;
    estimatedDelivery: Localized;
    deliveryDaysMin?: number | null;
    deliveryDaysMax?: number | null;
    returnsEnabled?: boolean;
    returnWindowDays?: number;
    warrantyEnabled: boolean;
    warrantyMonths: number;
    maxQuantityPerItem: number;
  };
  payments: { card: boolean; applepay: boolean; stcpay: boolean; tabby: boolean; cod: boolean; gateway: string; sandbox: boolean };
  reviewsEnabled: boolean;
  checkoutRecovery?: { enabled: boolean };
  seo?: { title?: Localized; description?: Localized };
  /** Measurement tag IDs (Admin → Settings → SEO); empty = off. */
  tracking?: { ga4Id: string; metaPixelId: string; tiktokPixelId: string; snapPixelId: string; askConsent: boolean };
  announcement?: { enabled: boolean; text: Localized; link: string };
  /** Storefront Customer Support assistant (Admin → Customer Support). */
  supportChat?: {
    enabled: boolean;
    guestAccess: boolean;
    welcome: Localized;
    hours: Localized;
    languages: string[];
    channels: { whatsapp: boolean; email: boolean; tickets: boolean };
  };
};

export type QuoteLine = {
  productId: string;
  slug: string;
  sku: string;
  model: string;
  name: Localized;
  image: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  discount: number;
  available: boolean;
  maxQuantity: number;
  warrantyMonths: number;
};

export type Quote = {
  lines: QuoteLine[];
  issues: { productId?: string; code: string; message: string }[];
  subtotal: number;
  discountTotal: number;
  discount: { code: string; id: string; automatic?: boolean; title?: Localized } | null;
  discountError: string | null;
  /** invalid | not_active | expired | usage_limit | min_order | already_used | not_applicable */
  discountErrorCode?: string | null;
  /** Minimum order (halalas) when discountErrorCode is 'min_order'. */
  discountMinOrder?: number | null;
  deliveryFee: number;
  codFee: number;
  codAvailable: boolean;
  /** '' | disabled | below_min | above_max | city */
  codUnavailableReason?: string;
  /** 'paused' = delivery paused store-wide; 'city' = the city is outside every delivery zone. */
  shippingUnavailableReason?: '' | 'paused' | 'city';
  /** Delivery zone that priced the quote (once the delivery city is known). */
  zone?: { key: string; name: Localized; estimatedDelivery: Localized } | null;
  shippingAvailable?: boolean;
  total: number;
  vatRate: number;
  vatAmount: number;
  currency: string;
};

export type OrderView = {
  id?: string;
  orderNumber: string;
  createdAt: string;
  status: string;
  paymentStatus: string;
  paymentMethod?: string;
  contact?: { name: string; email: string; phone: string };
  shippingAddress?: Record<string, string>;
  items: { name: Localized; quantity: number; image: string; unitPrice?: number; lineTotal?: number; sku?: string; slug?: string; warrantyMonths?: number }[];
  subtotal?: number;
  discountTotal?: number;
  discountCode?: string | null;
  deliveryFee?: number;
  codFee?: number;
  total: number;
  vatAmount?: number;
  vatRate?: number;
  delivery?: { courier?: string; trackingNumber?: string; trackingUrl?: string; shippedAt?: string; deliveredAt?: string; estimatedDelivery?: Localized };
  reservationExpiresAt?: string;
  history: { status: string; note: string; at: string }[];
};

export type Me = {
  _id: string;
  type: 'customer' | 'staff';
  name: string;
  email: string;
  phone?: string;
  preferredLang?: Lang;
  title?: string;
  role?: { key: string; name: Localized; permissions: string[] } | null;
  /** Staff only: two-factor authentication state. */
  mfa?: { enabled: boolean; required: boolean };
};

export type Address = {
  _id?: string;
  label?: string;
  fullName: string;
  phone: string;
  city: string;
  district: string;
  street: string;
  buildingNumber: string;
  postalCode: string;
  shortAddress: string;
  notes: string;
  isDefault?: boolean;
};

/** GET /api/home/videos — homepage video showcase (Admin → Website → Homepage videos). */
export type HomeVideoItem = {
  id: string;
  position: number;
  provider: 'youtube' | 'vimeo' | 'facebook' | 'file';
  title: Localized;
  description: Localized;
  posterUrl: string;
  posterAlt: Localized;
  /** Official click-to-play player (YouTube / Vimeo / Facebook); null for files. */
  embedUrl: string | null;
  /** Direct or uploaded file; null for embeds. */
  fileUrl: string | null;
  mime: string | null;
  fit: 'cover' | 'contain';
  mutedPreview: boolean;
  loop: boolean;
  durationSec: number | null;
  uploadDate: string | null;
};
export type HomeVideoSectionData = { enabled: boolean; eyebrow: Localized; title: Localized; subtitle: Localized; videos: HomeVideoItem[] };
