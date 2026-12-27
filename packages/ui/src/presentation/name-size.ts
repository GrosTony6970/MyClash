/**
 * How large a name can be. A name is never cut with "…" on this screen: a long one gets smaller, or
 * takes more lines. The three sizes are the three kinds of name; each scene gives a kind its own type.
 */
export type NameSize = 'hero' | 'title' | 'name';

/**
 * The two largest types of a name. The display face draws its letters wider when they are smaller
 * (`opsz`), so a name that fits a 1080p screen broke in the middle of a word on a 720p one. Each type
 * keeps the drawing that it has at 1920px: the same picture on every screen.
 */
export const HERO_TYPE = "text-stage-hero [font-variation-settings:'opsz'_144]";
export const TITLE_TYPE = "text-stage-title [font-variation-settings:'opsz'_77]";

/** The letters that one line of the Fighter's own step holds, in the two largest types. */
const HERO_LETTERS = 10;
const TITLE_LETTERS = 18;
/** More lines than this in that type, and the numbers below leave the screen. */
const HERO_LINES = 2;
const TITLE_LINES = 4;

/**
 * A capital inside a word, and a letter outside the Latin alphabet (which the display face does not
 * have), take about a quarter more room than a small Latin letter. Measured on 2026-12-27: with no
 * such rule, "MONTGOMERY" is wider than its column.
 */
const WIDE_LETTER = 1.25;
const isWide = (letter: string, at: number) =>
  letter > '\u024f' || (at > 0 && letter !== letter.toLowerCase());

/** The pieces that a line cannot break: it breaks at a space, and after a hyphen. */
const wordsOf = (name: string) => name.match(/[^\s-]+/g) ?? [];

const lettersOf = (word: string) =>
  [...word].reduce((sum, letter, at) => sum + (isWide(letter, at) ? WIDE_LETTER : 1), 0);

/** How many lines this name takes, at so many letters a line. */
function linesOf(name: string, perLine: number): number {
  let lines = 0;
  let room = 0;
  for (const letters of wordsOf(name).map(lettersOf)) {
    if (letters > room) {
      lines += 1;
      room = perLine;
    }
    room -= letters;
  }
  return lines;
}

export function nameSizeOf(given: string, family: string): NameSize {
  const longest = Math.max(0, ...wordsOf(`${given} ${family}`).map(lettersOf));
  const fits = (perLine: number, lines: number) =>
    longest <= perLine && linesOf(given, perLine) + linesOf(family, perLine) <= lines;
  if (fits(HERO_LETTERS, HERO_LINES)) return 'hero';
  return fits(TITLE_LETTERS, TITLE_LINES) ? 'title' : 'name';
}

/** A school's name past this takes the smaller type, so that it has two lines at most. */
export const isLongSchool = (name: string) => name.length > 36;

/** A text of the Fighter's own with this many wide letters would take four lines in the larger type. */
const MANY_WIDE = 30;
export const isWideText = (text: string) =>
  (text.match(/[\p{Lu}\p{Extended_Pictographic}mw]/gu) ?? []).length > MANY_WIDE;

/**
 * A full name as its two lines, while only the scoreboard's text is known: the first word, then the
 * rest. One word is a family name alone.
 */
export function splitName(name: string): [given: string, family: string] {
  const at = name.indexOf(' ');
  return at === -1 ? ['', name] : [name.slice(0, at), name.slice(at + 1)];
}
