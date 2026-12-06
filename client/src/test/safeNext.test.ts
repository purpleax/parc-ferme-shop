import { describe, expect, it } from 'vitest';
import { safeNext } from '../lib/safeNext';

describe('safeNext (post-login redirect target)', () => {
  it('keeps same-site paths, including query and hash', () => {
    expect(safeNext('/checkout')).toBe('/checkout');
    expect(safeNext('/admin')).toBe('/admin');
    expect(safeNext('/shop?category=helmets#top')).toBe('/shop?category=helmets#top');
  });

  it('falls back to the home page when nothing is given', () => {
    expect(safeNext(null)).toBe('/');
    expect(safeNext('')).toBe('/');
  });

  it('rejects anything that would leave the site', () => {
    for (const hostile of [
      '//example.com',
      '/\\example.com/',
      '\\\\example.com',
      '/\t/example.com',
      '/\n/example.com',
      'https://example.com',
      'javascript:alert(1)',
      'example.com',
      '/ok\\..//example.com',
    ]) {
      expect(safeNext(hostile), hostile).toBe('/');
    }
  });
});
