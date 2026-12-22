import { describe, expect, it } from 'vitest';
import { cleanHtmlText, decodeHtml } from './hema-ratings-html';

describe('decodeHtml', () => {
  it.each([
    ['a decimal number', 'L&#39;&#201;p&#233;e', "L'Épée"],
    ['a hex number, either case', '&#xe9;&#XE9;', 'éé'],
    ['a letter past the first plane', '&#128481;', '🗡'],
    ['the named ones', '&lt;A &amp; B&gt; &quot;C&quot;&nbsp;D', '<A & B> "C" D'],
  ])('reads %s', (_what, source, text) => {
    expect(decodeHtml(source)).toBe(text);
  });

  it.each([
    ['&amp;lt;', '&lt;'],
    ['&amp;#233;', '&#233;'],
    ['&#38;amp;', '&amp;'],
  ])('decodes %s once, not twice', (source, text) => {
    expect(decodeHtml(source)).toBe(text);
  });

  it.each(['&#0;', '&#xD800;', '&#1114112;'])(
    '%s is no character: a replacement mark',
    (source) => {
      expect(decodeHtml(source)).toBe('\uFFFD');
    },
  );

  it('leaves an entity it does not know, and a bare &', () => {
    expect(decodeHtml('R&D &eacute; &#; &#99999999999;')).toBe('R&D &eacute; &#; &#99999999999;');
  });
});

describe('cleanHtmlText', () => {
  it('drops the tags, decodes, and folds the spaces, a numeric hard space included', () => {
    expect(cleanHtmlText('\r\n <i title="X"></i> <a href="/e/1/">Troph&#233;e&#160; Un</a> ')).toBe(
      'Trophée Un',
    );
  });
});
