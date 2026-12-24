import { describe, expect, it } from 'vitest';
import { heroPreloadTags, homeDataTag } from '../src/modules/seo/hero-preload';

type Home = Parameters<typeof heroPreloadTags>[0];
const home = (hero: Record<string, unknown>) => ({ hero: { sortOrder: -1, videoUrl: '', mobileVideoUrl: '', posterUrl: '', mobilePosterUrl: '', banners: [], ...hero } }) as unknown as Home;

describe('homepage hero preload', () => {
  it('names the first banner, by sort order, with separate phone and desktop images', () => {
    const tags = heroPreloadTags(
      home({
        banners: [
          { sortOrder: 2, imageUrl: { ar: '/brand/hero/b-ar.jpg', en: '/brand/hero/b-en.jpg' } },
          { sortOrder: 1, imageUrl: { ar: '/brand/hero/a-ar.jpg', en: '/brand/hero/a-en.jpg' }, mobileImageUrl: { ar: '/brand/hero/a-m.jpg', en: '/brand/hero/a-m.jpg' } },
        ],
      }),
      'en',
    );
    expect(tags).toContain('href="/brand/hero/a-m.jpg" media="(max-width: 639px)"');
    expect(tags).toContain('href="/brand/hero/a-en.jpg" media="(min-width: 640px)"');
    expect(tags).not.toContain('b-en');
  });

  it('asks Cloudinary for the same sizes the page asks for, replacing a stored delivery prefix', () => {
    const tags = heroPreloadTags(home({ banners: [{ imageUrl: 'https://res.cloudinary.com/x/image/upload/f_auto,q_auto,c_limit,w_1600/v1/hero' }] }), 'ar');
    expect(tags).toContain('href="https://res.cloudinary.com/x/image/upload/c_limit,w_2560,f_auto,q_auto/v1/hero"');
    expect(tags).toContain('c_limit,w_800,f_auto,q_auto/v1/hero 800w');
    expect(tags).toContain('imagesizes="100vw"');
  });

  it('adds nothing when there is no hero image', () => {
    expect(heroPreloadTags(home({}), 'ar')).toBe('');
  });

  it('puts the homepage data in the page as JSON the browser does not run, with "<" escaped', () => {
    const tag = homeDataTag({ hero: { title: '</script><script>alert(1)</script>' } });
    expect(tag.startsWith('<script type="application/json" id="celibery-home-data">')).toBe(true);
    expect(tag.match(/<\/script>/g)).toHaveLength(1);
    const json = tag.slice(tag.indexOf('>') + 1, tag.lastIndexOf('</script>'));
    expect(JSON.parse(json)).toEqual({ hero: { title: '</script><script>alert(1)</script>' } });
  });
});
