const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };

/** The character of a numeric entity; the replacement mark when the number names none. */
function characterOf(code: number): string {
  if (code === 0xa0) return ' ';
  const isCharacter = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
  return isCharacter ? String.fromCodePoint(code) : '\uFFFD';
}

/**
 * HEMA Ratings writes its accents as numbers (`&#233;`). One pass, so a text encoded twice is decoded
 * once: `&amp;lt;` reads `&lt;`, never `<`. An entity not known here stays as written.
 */
export function decodeHtml(value: string): string {
  return value.replace(
    /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|(amp|lt|gt|quot|nbsp));/g,
    (_entity, decimal?: string, hex?: string, name?: string) =>
      name ? NAMED[name]! : characterOf(decimal ? parseInt(decimal, 10) : parseInt(hex!, 16)),
  );
}

/**
 * Read-side defence against the snapshot's HTML residue. The sync
 * worker's parseHtml strips tags BEFORE decoding entities, so escaped
 * anchors in the upstream listing survive in three shapes by the time
 * they reach storage:
 *
 *   1. Well-formed pairs    — `<a href="...">X</a>`.
 *   2. Leading attribute    — `href="...">X` (the opening `<a ` was
 *                              consumed by the parser, leaving the
 *                              attribute tail and its closing `>`).
 *   3. Trailing orphan tag  — `X <a` (the closing `>` of the tag never
 *                              made it through, so the regex can't
 *                              recognize it as a tag).
 *
 * Real-world cases combine 2 + 3 around the visible text, e.g.
 *   `href="/fighters/details/5716/"> De Feu et d'Acier <a`
 * which the old single-pass `/<[^>]+>/g` regex left untouched. Four
 * passes here, in order:
 *
 *   - Decode entities first so post-decode `<` / `>` get caught by
 *     subsequent strips.
 *   - Strip a leading `attr="value">` fragment — gated on the
 *     `attr=` prefix so a legitimate `Bigger > Smaller`-style value
 *     isn't truncated.
 *   - Strip well-formed tags (the original behaviour).
 *   - Strip a trailing `<tag…` fragment — gated on `<` followed by an
 *     alphabetic char so `I <3 fencing` isn't mangled.
 */
export function cleanHtmlText(html: string): string {
  return decodeHtml(html)
    .replace(/^\s*[a-zA-Z-]+\s*=\s*"[^"]*"\s*>\s*/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/<[a-zA-Z][^>]*$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
