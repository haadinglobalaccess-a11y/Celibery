import { describe, expect, it } from 'vitest';
import { llmsFullTxt, llmsTxt } from '../../src/modules/catalog/catalog.controller';
import { profileUrl } from '../../src/modules/seo/prerender';

const base = {
  siteUrl: 'https://shop.test',
  storeName: 'CELIBERY International',
  description: '',
  categories: [
    { slug: 'power-banks', name: 'Power Banks', productCount: 2, description: 'For phones\nand tablets.' },
    { slug: 'cables', name: 'Cables', productCount: 0 },
  ],
  campaigns: [],
  pages: [],
  delivery: '',
  payments: [],
  contact: {},
};

describe('AI discovery files', () => {
  it('llms.txt says what the store sells, answers the FAQ and links both languages', () => {
    const t = llmsTxt({ ...base, guides: [{ slug: 'g', title: 'Guide', excerpt: 'Short answer.' }], faqs: [{ question: 'Is delivery free?', answer: 'Yes,\nin Saudi Arabia.' }] });
    expect(t).toContain('> Online store in Saudi Arabia for CELIBERY products: power banks. Arabic');
    expect(t).toContain('2 products. For phones and tablets.');
    expect(t).toContain('### Is delivery free?\nYes, in Saudi Arabia.');
    expect(t).toContain('[Arabic](https://shop.test/ar/blog/g)): Short answer.');
    expect(llmsTxt(base)).not.toContain('## Common questions');
  });

  it('llms-full.txt gives watt-hours and lists each fact once', () => {
    const spec = (en: string, v: string) => ({ label: { en }, value: { en: v } });
    const t = llmsFullTxt({
      siteUrl: 'https://shop.test',
      storeName: 'CELIBERY',
      categories: [{ id: '1', slug: 'power-banks', name: 'Power Banks', nameAr: '' }],
      products: [{ slug: 'p', sku: 'S1', model: 'CEL20', name: { en: 'PB' }, price: 7995, stock: 1, category: '1', attributes: { capacityMah: 20000 }, specs: [spec('Model', 'CEL20'), spec('Capacity', '20,000mAh'), spec('Output', '22.5W')] }],
    });
    expect(t).toContain('- Capacity: 20,000 mAh (about 74 Wh at 3.7 V)');
    expect(t.match(/CEL20/g)).toHaveLength(1);
    expect(t.match(/Capacity/g)).toHaveLength(1);
    expect(t).toContain('- Output: 22.5W');
  });

  it('social profile links lose share tracking, other links keep their query', () => {
    expect(profileUrl('https://www.instagram.com/celibery?vrfl=abc')).toBe('https://www.instagram.com/celibery');
    expect(profileUrl('https://www.snapchat.com/add/x?share_id=1&locale=en')).toBe('https://www.snapchat.com/add/x');
    expect(profileUrl('https://www.facebook.com/profile.php?id=5')).toBe('https://www.facebook.com/profile.php?id=5');
  });
});
