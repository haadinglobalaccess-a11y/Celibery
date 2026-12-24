import { describe, expect, it } from 'vitest';
import { richHtml } from '../src/modules/seo/prerender';

describe('blog article links for crawlers', () => {
  const base = 'https://celibery.international';

  it('links same-site paths and https URLs, and keeps only the label for anything else', () => {
    const html = richHtml('See [power banks](/ar/c/power-banks), [GaN](https://example.com/gan) and [bad](javascript:alert(1)) or [two](//evil.com).', base);
    expect(html).toContain('<a href="https://celibery.international/ar/c/power-banks">power banks</a>');
    expect(html).toContain('<a href="https://example.com/gan">GaN</a>');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('evil.com');
    expect(html).toContain(' bad');
  });

  it('without a base (product descriptions) shows the label only', () => {
    expect(richHtml('Read [the guide](/ar/blog/x).')).toBe('<p>Read the guide.</p>');
  });

  it('escapes the label', () => {
    expect(richHtml('[A & B](/ar)', base)).toContain('<a href="https://celibery.international/ar">A &amp; B</a>');
  });
});
