/**
 * A text in its box, for every text on a card of the recap: it shrinks to a smallest size, then breaks in two lines,
 * then ends with "…". It never leaves its box. Where the box stands is the drawing's: it knows only once the text is
 * fitted. Pure: how wide a text is comes from the caller (a canvas, or a test).
 */
export interface TextBox {
  width: number;
  lines: 1 | 2;
  /** The largest size, in pixels, and the smallest. */
  size: number;
  least: number;
}

export type WidthOf = (text: string, size: number) => number;

export interface FittedText {
  lines: string[];
  size: number;
}

const STEP = 2;

/** Does a line stay whole at the space between these two? A number holds its words, and no line starts with a dot. */
const holds = (before: string, after: string) =>
  after.startsWith('·') || /\d$/.test(before) || (/^\d/.test(after) && !before.endsWith('·'));

/** What a line cannot break. A no-break space is no space here: it holds its two words too. */
function piecesOf(text: string): string[] {
  const pieces: string[] = [];
  for (const word of text.split(/[ \n\t]+/).filter(Boolean)) {
    const before = pieces.at(-1);
    if (before !== undefined && holds(before, word)) pieces.push(`${pieces.pop()} ${word}`);
    else pieces.push(word);
  }
  return pieces;
}

function cut(text: string, fits: (line: string) => boolean): string {
  if (fits(text)) return text;
  const letters = [...text];
  while (letters.length > 0 && !fits(`${letters.join('').trimEnd()}…`)) letters.pop();
  return `${letters.join('').trimEnd()}…`;
}

/** The most even of the breaks that hold; with none, the first line is filled and the second is cut. */
function inTwo(words: string[], fits: (line: string) => boolean, width: (line: string) => number) {
  const breaks = words
    .slice(1)
    .map((_, at) => [words.slice(0, at + 1).join(' '), words.slice(at + 1).join(' ')] as const)
    .filter(([first]) => fits(first));
  const widest = ([first, second]: readonly [string, string]) =>
    Math.max(width(first), width(second));
  const [even] = breaks
    .filter(([, second]) => fits(second))
    .sort((one, other) => widest(one) - widest(other));
  if (even) return [...even];
  const filled = breaks.at(-1);
  return filled ? [filled[0], cut(filled[1], fits)] : [cut(words.join(' '), fits)];
}

export function fitText(text: string, box: TextBox, widthOf: WidthOf): FittedText {
  const words = piecesOf(text);
  if (words.length === 0) return { lines: [], size: box.size };
  const line = words.join(' ');
  let size = box.size;
  while (size > box.least && widthOf(line, size) > box.width) {
    size = Math.max(box.least, size - STEP);
  }
  const fits = (part: string) => widthOf(part, size) <= box.width;
  if (fits(line)) return { lines: [line], size };
  if (box.lines === 1) return { lines: [cut(line, fits)], size };
  return { lines: inTwo(words, fits, (part) => widthOf(part, size)), size };
}

/**
 * The same, with a smaller smallest size each time the text would be cut: a long name takes two large lines before
 * two small ones, and "…" comes last of all.
 */
export function fitWhole(
  text: string,
  box: Omit<TextBox, 'least'>,
  leasts: readonly [number, ...number[]],
  widthOf: WidthOf,
): FittedText {
  const whole = piecesOf(text).join(' ');
  let fitted = fitText(text, { ...box, least: leasts[0] }, widthOf);
  for (const least of leasts.slice(1)) {
    if (fitted.lines.join(' ') === whole) break;
    fitted = fitText(text, { ...box, least }, widthOf);
  }
  return fitted;
}
