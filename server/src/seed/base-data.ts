/**
 * Base (non-demo) data: the six confirmed categories, default roles, collections, campaign
 * templates and the policy pages. Contains no invented business facts: store details the client
 * still has to supply come from Admin → Settings and are simply left out until entered.
 *
 * Arabic names/copy are drafts written for native Saudi review (Q12), not final marketing copy.
 */
import type { FilterKey } from '../models/Category';
import { POLICY_PAGES } from './policies';

export const CATEGORIES: { slug: string; name: { ar: string; en: string }; filters: FilterKey[]; sortOrder: number; image: string }[] = [
  { slug: 'headphones', name: { ar: 'سماعات', en: 'Headphones' }, filters: ['price', 'connector', 'color', 'availability'], sortOrder: 1, image: '/placeholders/headphones.svg' },
  { slug: 'power-banks', name: { ar: 'باور بانك', en: 'Power Banks' }, filters: ['price', 'capacityMah', 'powerW', 'connector', 'color', 'availability'], sortOrder: 2, image: '/placeholders/power-banks.svg' },
  { slug: 'car-essentials', name: { ar: 'مستلزمات السيارة', en: 'Car Essentials' }, filters: ['price', 'powerW', 'connector', 'color', 'availability'], sortOrder: 3, image: '/placeholders/car-essentials.svg' },
  { slug: 'cables', name: { ar: 'كابلات', en: 'Cables' }, filters: ['price', 'connector', 'powerW', 'color', 'availability'], sortOrder: 4, image: '/placeholders/cables.svg' },
  { slug: 'charging-adapters', name: { ar: 'رؤوس الشحن', en: 'Charging Adapters' }, filters: ['price', 'powerW', 'connector', 'color', 'availability'], sortOrder: 5, image: '/placeholders/charging-adapters.svg' },
  { slug: 'tech-essentials', name: { ar: 'أساسيات تقنية', en: 'Tech Essentials' }, filters: ['price', 'color', 'availability'], sortOrder: 6, image: '/placeholders/tech-essentials.svg' },
];

export const COLLECTIONS = [
  { slug: 'bundles', kind: 'bundles', title: { ar: 'الباقات وأطقم الهدايا', en: 'Bundles & Gift Kits' }, showOnHome: true, sortOrder: 1 },
  { slug: 'best-sellers', kind: 'best_sellers', title: { ar: 'الأكثر مبيعاً', en: 'Best Sellers' }, showOnHome: false, sortOrder: 2 },
  { slug: 'for-travel', kind: 'use_case', title: { ar: 'للسفر', en: 'For Travel' }, showOnHome: false, sortOrder: 3 },
  { slug: 'for-work', kind: 'use_case', title: { ar: 'للعمل', en: 'For Work' }, showOnHome: false, sortOrder: 4 },
  { slug: 'for-fitness', kind: 'use_case', title: { ar: 'للرياضة', en: 'For Fitness' }, showOnHome: false, sortOrder: 5 },
  { slug: 'for-home', kind: 'use_case', title: { ar: 'للمنزل', en: 'For Home' }, showOnHome: false, sortOrder: 6 },
] as const;

/** Inactive campaign templates — staff set dates, products and discounts before activating. */
export const CAMPAIGNS = [
  { slug: 'ramadan', kind: 'ramadan', title: { ar: 'عروض رمضان', en: 'Ramadan Offers' } },
  { slug: 'eid', kind: 'eid', title: { ar: 'هدايا العيد', en: 'Eid Gifts' } },
  { slug: 'national-day', kind: 'national_day', title: { ar: 'اليوم الوطني السعودي', en: 'Saudi National Day' }, accentColor: '#006C35' },
  { slug: 'umrah-travel', kind: 'umrah_travel', title: { ar: 'أطقم العمرة والسفر', en: 'Umrah & Travel Kits' } },
] as const;

/**
 * Policy pages: the full texts live in ./policies.ts (version 2). Store facts in them are
 * placeholders filled from Admin → Settings (modules/catalog/policy-vars.ts).
 */
export const PAGES = POLICY_PAGES;
