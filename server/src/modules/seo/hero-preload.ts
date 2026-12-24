import { classifyVideoUrl } from '../../lib/media-url';
import { homePayload } from '../catalog/catalog.service';

/**
 * <link rel="preload"> tags for the homepage's first hero image, written into the app page people get
 * for /, /ar and /en. Without them the browser finds that image only after the JavaScript has run and
 * /api/home has answered: PageSpeed (21 Dec 2026, mobile) measured 940 ms of "resource load delay"
 * on the LCP image and LCP 3.9 s.
 *
 * The choice of slide and of URLs mirrors client/src/three-d/CinematicHero.tsx and client/src/lib/media.tsx
 * (stillImage, cloudinarySrcSet, responsiveImg) — keep them in step, or the browser downloads twice.
 */
type Loc = { ar?: string; en?: string } | string | undefined | null;
const L = (v: Loc, lang: 'ar' | 'en') => (typeof v === 'string' ? v : (v?.[lang] || v?.ar || v?.en || ''));

function stillImage(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  const v = classifyVideoUrl(url);
  if (!v) return url;
  return v.type === 'youtube' ? `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg` : undefined;
}

const CLOUDINARY_UPLOAD = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.+)$/;
/** Same rule as the client: a stored delivery-only prefix (f_auto,q_auto,c_limit,w_N/) is replaced. */
const DELIVERY_ONLY = /^(?:(?:f_auto|q_auto(?::\w+)?|c_limit|w_\d+),)*(?:f_auto|q_auto(?::\w+)?|c_limit|w_\d+)\//;
function split(url: string): [string, string] | null {
  const m = CLOUDINARY_UPLOAD.exec(url);
  if (!m) return null;
  const rest = m[2].replace(DELIVERY_ONLY, '');
  return /^[a-z]{1,3}_/.test(rest) ? null : [m[1], rest];
}
const srcSet = (url: string, widths: number[]) => {
  const s = split(url);
  return s ? widths.map((w) => `${s[0]}c_limit,w_${w},f_auto,q_auto/${s[1]} ${w}w`).join(', ') : undefined;
};
const at = (url: string, w: number) => {
  const s = split(url);
  return s ? `${s[0]}c_limit,w_${w},f_auto,q_auto/${s[1]}` : url;
};

const HERO_W = [800, 1200, 1600, 2000, 2560];
const HERO_MOBILE_W = [480, 800, 1200];
const attr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

type Slide = { sortOrder: number; image?: string; poster?: string; mobileImage?: string; video?: string };

export function heroPreloadTags(home: Awaited<ReturnType<typeof homePayload>>, lang: 'ar' | 'en'): string {
  const h = home.hero as typeof home.hero & { banners: Array<Record<string, unknown>> };
  const slides: Slide[] = [];
  if (h.videoUrl || h.mobileVideoUrl || h.posterUrl || h.mobilePosterUrl) {
    slides.push({ sortOrder: h.sortOrder ?? -1, image: stillImage(h.posterUrl), mobileImage: stillImage(h.mobilePosterUrl), video: h.videoUrl });
  }
  for (const b of h.banners) {
    slides.push({
      sortOrder: (b.sortOrder as number | undefined) ?? 0,
      image: stillImage(L(b.imageUrl as Loc, lang) || (b.posterUrl as string | undefined)),
      poster: stillImage(b.posterUrl as string | undefined),
      mobileImage: stillImage(L(b.mobileImageUrl as Loc, lang)),
      video: b.videoUrl as string | undefined,
    });
  }
  if (!slides.length) return '';
  slides.sort((a, b) => a.sortOrder - b.sortOrder);
  const s = slides[0];
  const video = classifyVideoUrl(s.video ?? '');
  const desktop = (video && s.poster) || s.image || s.mobileImage;
  if (!desktop) return '';
  const tag = (href: string, set: string | undefined, sizes: string | undefined, media?: string) =>
    `<link rel="preload" as="image" href="${attr(href)}"${set ? ` imagesrcset="${attr(set)}" imagesizes="${sizes}"` : ''}${media ? ` media="${media}"` : ''} fetchpriority="high" />`;
  const dSet = srcSet(desktop, HERO_W);
  const dHref = dSet ? at(desktop, HERO_W[HERO_W.length - 1]) : desktop;
  if (!s.mobileImage) return tag(dHref, dSet, '100vw');
  const mSet = srcSet(s.mobileImage, HERO_MOBILE_W);
  return tag(s.mobileImage, mSet, '100vw', '(max-width: 639px)') + tag(dHref, dSet, '100vw', '(min-width: 640px)');
}

/**
 * The /api/home payload as a JSON data block (not run as script, so the Content Security Policy
 * allows it). The storefront reads it on the first visit instead of waiting for the API after its
 * JavaScript has loaded (hooks.ts → useCached). "<" is escaped so stored text cannot close the tag.
 */
export function homeDataTag(home: unknown): string {
  return `<script type="application/json" id="celibery-home-data">${JSON.stringify(home).replace(/</g, '\\u003c')}</script>`;
}

/** The app page with the hero preload and the homepage data added; the plain page when anything goes wrong. */
export async function homeShell(indexHtml: string, lang: 'ar' | 'en'): Promise<string> {
  try {
    // A cold homepage cache can take seconds (lib/public-cache.ts); the page never waits for it.
    const home = await Promise.race([homePayload(), new Promise<null>((r) => setTimeout(() => r(null), 400).unref?.())]);
    if (!home) return indexHtml;
    const tags = heroPreloadTags(home, lang);
    return indexHtml.replace('</head>', `${tags ? `${tags}\n` : ''}${homeDataTag(home)}\n</head>`);
  } catch {
    return indexHtml;
  }
}
