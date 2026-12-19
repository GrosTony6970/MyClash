import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GUIDE_PAGES, guideOf } from './guide-address';

/** The marketing site's guide pages, one Markdown file per page and language. */
const GUIDE = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  '..',
  'web-marketing',
  'src',
  'content',
  'guide',
);

describe('the guide address', () => {
  it.each(GUIDE_PAGES)('names a page, %s, that the guide has in both languages', (page) => {
    expect(existsSync(join(GUIDE, 'en', `${page}.md`))).toBe(true);
    expect(existsSync(join(GUIDE, 'fr', `${page}.md`))).toBe(true);
  });

  it('answers French at the root and English under /en, with no trailing slash', () => {
    expect(guideOf('myclash.fr', 'formats')).toEqual({
      guide: {
        en: 'https://myclash.fr/en/guide/formats',
        fr: 'https://myclash.fr/guide/formats',
      },
    });
  });

  it('leaves the address out with no DOMAIN', () => {
    expect(guideOf(null, 'rulesets')).toEqual({});
  });
});
