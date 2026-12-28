/**
 * One card on a canvas of 1080 × 1350: the approved look, "the poster" (rulings 1903, 1920, 1952). One flat
 * colour, and a number or a sentence that fills it. The sizes are the mockup's: 1% of the card's width is 10.8 pixels here.
 *
 * A card is built from its foot up, so that the number takes the room that the words leave. It knows no React and
 * no network, and each text goes through `fitWhole`: none leaves its box.
 */
import type { CardFace, CardLine } from './card-face';
import {
  BASELINE,
  fit,
  type Fitted,
  heightOf,
  type Pen,
  type PlacedText,
  type TextType,
  widthIn,
  write,
} from './card-pen';
import { fitWhole, type WidthOf } from './text-box';

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

/** The values of the tokens, read from the root of the page. */
export interface CardInks {
  accent: string;
  accentForeground: string;
  foreground: string;
  background: string;
  gold: string;
}

/** Each ground, and the one ink of its words. Never white on gold, nor gold as an ink. */
export const GROUND_INKS: Record<
  CardFace['ground'],
  { fill: keyof CardInks; ink: keyof CardInks }
> = {
  red: { fill: 'accent', ink: 'accentForeground' },
  paper: { fill: 'background', ink: 'accent' },
  ink: { fill: 'foreground', ink: 'background' },
  gold: { fill: 'gold', ink: 'foreground' },
};

const DISPLAY = { face: 'display', weight: 600 } as const;
const BODY = { face: 'body', weight: 400 } as const;

const TYPES = {
  kicker: { ...BODY, weight: 600, size: 46, leasts: [38, 32], leading: 1.3, lines: 2 },
  big: {
    ...DISPLAY,
    weight: 800,
    size: 756,
    leasts: [120],
    leading: 0.74,
    lines: 1,
    tracking: -0.05,
  },
  suffix: { ...DISPLAY, weight: 800, size: 302, leasts: [48], leading: 0.83, lines: 1 },
  unit: { ...DISPLAY, weight: 800, size: 378, leasts: [60], leading: 0.74, lines: 1 },
  name: {
    ...DISPLAY,
    size: 152,
    leasts: [112, 84, 60, 48],
    leading: 0.95,
    lines: 2,
    tracking: -0.02,
  },
  /** A card with no number: its sentence is the poster. */
  headline: {
    ...DISPLAY,
    size: 240,
    leasts: [216, 160, 112, 84, 60],
    leading: 0.95,
    lines: 2,
    tracking: -0.02,
  },
  sentence: { ...DISPLAY, size: 98, leasts: [82, 64], leading: 1.12, lines: 2 },
  detail: { ...BODY, size: 48, leasts: [42, 34], leading: 1.4, lines: 2 },
  row: { ...BODY, size: 48, leasts: [40, 34], leading: 1.3, lines: 1 },
  foot: { ...BODY, size: 38, leasts: [34, 28], leading: 1.35, lines: 2 },
  brand: { ...DISPLAY, weight: 700, size: 52, leasts: [52], leading: 1, lines: 1 },
  initials: { ...DISPLAY, weight: 700, size: 238, leasts: [80], leading: 1, lines: 1 },
} as const satisfies Record<string, TextType>;

const EDGE = 86;
const INNER = CARD_WIDTH - 2 * EDGE;
/** The number hangs out a little to the left, as in the mockup: its first letter holds some room of its own. */
const BIG_EDGE = 64;
const GAP = 43;
/** Between the words and the foot, or the rows. */
const REST = 65;
const DETAIL_GAP = 20;
/** At least this under the small line at the top. */
const BIG_GAP = 34;

/** A "g" of one line does not touch a "d" of the next. */
const POSTER_LEADING = 1.08;

/** With rows or a line under it, the number and its sentence are smaller. */
const TIGHT = { big: 410, sentence: 82 };
const ROW_HEIGHT = 104;
const FOUR_ROWS_HEIGHT = 88;
const MORE_ROWS_HEIGHT = 64;
const LINE_HEIGHT = 270;
/** The widths of the two lines, and the one of both when nobody won. */
const LINE = { hers: 15, other: 8, even: 12 };
const DOT = 17;
/** The other side's line is fainter than hers, and still seen. */
export const OTHER_LINE_ALPHA = 0.6;

/** "th" is this part of its number, and its letters start as high. */
const SUFFIX_PART = 0.4;
/** It stands a little over the end of the last digit. */
const SUFFIX_GAP = -0.026;
/** The "h" of "3 h 30" and the "min" of "42 min" are this part of their digits, and stand on the same line. */
const UNIT_PART = 0.5;

const PORTRAIT = 605;
/** The portrait runs out of the card on the right. */
const PORTRAIT_OUT = 65;
/** The highest that the name stands, when the words under it leave the room. */
const NAME_TOP = 831;

const fromLeft = () => EDGE;
const fromRight = (width: number) => CARD_WIDTH - EDGE - width;

/** Answers where it ends. */
function drawKicker(pen: Pen, { kicker }: CardFace): number {
  let y = EDGE;
  for (const text of kicker.split('\n')) {
    const fitted = fit(pen, TYPES.kicker, text, INNER);
    write(pen, fitted, fromLeft, y);
    y += heightOf(fitted);
  }
  return y;
}

/** Answers where it starts. */
function drawFoot(pen: Pen, { foot }: CardFace): number {
  const bottom = CARD_HEIGHT - EDGE;
  const brand = fit(pen, TYPES.brand, foot.right, INNER / 2);
  const brandTop = bottom - heightOf(brand);
  write(pen, brand, fromRight, brandTop);
  const room = INNER - widthIn(pen, TYPES.brand)(foot.right, brand.size) - GAP;
  const lines = foot.left.map((text) => fit(pen, TYPES.foot, text, room));
  const top = bottom - lines.reduce((sum, line) => sum + heightOf(line), 0);
  let y = top;
  for (const line of lines) {
    write(pen, line, fromLeft, y);
    y += heightOf(line);
  }
  return Math.min(top, brandTop);
}

/** The middle square of the photo in the circle; with no photo a darker disc, and the initials on it. */
function drawPortrait(
  pen: Pen,
  portrait: HTMLImageElement | string,
  disc: { x: number; y: number; radius: number },
  { shade, ink }: { shade: string; ink: string },
) {
  const { ctx } = pen;
  const { x, y, radius } = disc;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  if (typeof portrait === 'string') {
    ctx.globalAlpha = 0.2;
    ctx.fillStyle = shade;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = ink;
    // As wide as the disc shows on both sides of its centre.
    const initials = fit(pen, TYPES.initials, portrait, 2 * (CARD_WIDTH - EDGE - x));
    write(pen, initials, (width) => x - width / 2, y - heightOf(initials) / 2);
    return;
  }
  const { naturalWidth, naturalHeight } = portrait;
  const side = Math.min(naturalWidth, naturalHeight);
  const [left, top] = [(naturalWidth - side) / 2, (naturalHeight - side) / 2];
  ctx.save();
  ctx.clip();
  ctx.drawImage(portrait, left, top, side, side, x - radius, y - radius, 2 * radius, 2 * radius);
  ctx.restore();
}

/** Answers the disc that the portrait has between the dates and the name. */
function drawCoverWords(pen: Pen, face: CardFace, top: number, bottom: number) {
  const name = fit(pen, TYPES.name, face.sentence, INNER);
  const detail = fit(pen, TYPES.detail, face.detail, INNER);
  const height = heightOf(name) + DETAIL_GAP + heightOf(detail);
  const nameTop = Math.min(NAME_TOP, bottom - GAP - height);
  write(pen, name, fromLeft, nameTop);
  write(pen, detail, fromLeft, nameTop + heightOf(name) + DETAIL_GAP);
  const radius = Math.min(PORTRAIT, nameTop - DETAIL_GAP - top) / 2;
  return { x: CARD_WIDTH + PORTRAIT_OUT - radius, y: top + radius, radius };
}

/** All the lines in one size: the one of the longest text. */
function fitRows(pen: Pen, rows: CardFace['rows']): { left: Fitted; right: Fitted }[] {
  const widthOf = widthIn(pen, TYPES.row);
  const inType = (type: TextType) =>
    rows.map((row) => {
      // The left has half of the line, and the right what the left leaves of the rest.
      const room = Math.max(
        (INNER - GAP) / 2,
        INNER - GAP - widthOf(row.left, type.leasts.at(-1)!),
      );
      const right = fit(pen, type, row.right, room);
      const taken = right.lines.map((line) => widthOf(line, right.size) + GAP);
      return { left: fit(pen, type, row.left, INNER - Math.max(0, ...taken)), right };
    });
  const size = Math.min(...inType(TYPES.row).flatMap(({ left, right }) => [left.size, right.size]));
  return inType({ ...TYPES.row, size, leasts: [size] });
}

function drawRows(pen: Pen, rows: CardFace['rows'], bottom: number): number {
  const height =
    rows.length > 4 ? MORE_ROWS_HEIGHT : rows.length > 2 ? FOUR_ROWS_HEIGHT : ROW_HEIGHT;
  const top = bottom - rows.length * height;
  for (const [at, { left, right }] of fitRows(pen, rows).entries()) {
    const y = top + at * height;
    pen.ctx.globalAlpha = 0.35;
    pen.ctx.fillRect(EDGE, y, INNER, 3);
    pen.ctx.globalAlpha = 1;
    write(pen, left, fromLeft, y + (height - heightOf(left)) / 2);
    write(pen, right, fromRight, y + (height - heightOf(right)) / 2);
  }
  return top;
}

/**
 * Her score and the other one, a step at each event, hers on top and with a dot at its end. A score that never
 * moves (a bout of doubles) is a flat line, and takes no more room than its dot.
 */
function drawLine({ ctx }: Pen, { hers, other, even }: CardLine, bottom: number) {
  const [low, high] = [Math.min(...hers, ...other), Math.max(...hers, ...other)];
  const height = high === low ? 2 * DOT : LINE_HEIGHT;
  const top = bottom - height;
  const x = (at: number) => EDGE + (at * (INNER - 2 * DOT)) / (hers.length - 1);
  const y = (score: number) =>
    bottom - DOT - ((score - low) * (height - 2 * DOT)) / (high - low || 1);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const { scores, width, alpha } of [
    { scores: other, width: even ? LINE.even : LINE.other, alpha: OTHER_LINE_ALPHA },
    { scores: hers, width: even ? LINE.even : LINE.hers, alpha: 1 },
  ]) {
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x(0), y(scores[0] ?? low));
    scores.slice(1).forEach((score, at) => {
      ctx.lineTo(x(at + 1), y(scores[at] ?? low));
      ctx.lineTo(x(at + 1), y(score));
    });
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(x(hers.length - 1), y(hers.at(-1) ?? low), DOT, 0, 2 * Math.PI);
  ctx.fill();
  return top;
}

/** The number in this size: its digits, its units and its suffix, each with where it starts, and where the last ends. */
function partsOfNumber(pen: Pen, big: string, suffix: string, size: number) {
  const parts: { text: Fitted; start: number; drop: number }[] = [];
  let end = 0;
  const add = (text: string, type: TextType, part: number, gap: number, drop = 0) => {
    const start = parts.length === 0 ? 0 : end + gap;
    const own = part * size;
    parts.push({ text: { lines: [text], size: own, type }, start, drop });
    // The tracking brings the last letter's end in too, where no letter follows: its ink stands further out.
    end = start + widthIn(pen, type)(text, own) - (type.tracking ?? 0) * own;
  };
  const space = widthIn(pen, TYPES.unit)(' ', UNIT_PART * size);
  const toTheLine = (TYPES.big.leading / 2 + BASELINE) * (1 - UNIT_PART) * size;
  for (const text of big.split(/\s/)) {
    if (/\p{L}/u.test(text)) add(text, TYPES.unit, UNIT_PART, space, toTheLine);
    else add(text, TYPES.big, 1, space);
  }
  if (suffix) add(suffix, TYPES.suffix, SUFFIX_PART, SUFFIX_GAP * size);
  return { parts, end };
}

/** As large as the room lets it be, its units and its suffix included. Its foot stands on `bottom`. */
function drawBig(pen: Pen, { big, suffix }: CardFace, most: number, top: number, bottom: number) {
  const { leading, leasts } = TYPES.big;
  const size = Math.min(most, (bottom - top) / leading);
  const box = { width: CARD_WIDTH - EDGE - BIG_EDGE, lines: 1, size } as const;
  const taken: WidthOf = (text, at) => partsOfNumber(pen, text, suffix, at).end;
  const number = fitWhole(big, box, [Math.min(leasts[0], size)], taken);
  const y = bottom - number.size * leading;
  for (const { text, start, drop } of partsOfNumber(
    pen,
    number.lines.join(' '),
    suffix,
    number.size,
  ).parts)
    write(pen, text, () => BIG_EDGE + start, y + drop);
}

/** A sentence with lines of its own, all in one size: as large as the longest of them and the room let it be. */
function fitPoster(pen: Pen, sentence: string, room: number): Fitted {
  const lines = sentence.split('\n');
  const size = Math.min(TYPES.headline.size, room / (lines.length * POSTER_LEADING));
  const type: TextType = { ...TYPES.headline, lines: 1, size, leading: POSTER_LEADING };
  return { lines, type, size: Math.min(...lines.map((line) => fit(pen, type, line, INNER).size)) };
}

function fitSentence(pen: Pen, face: CardFace, tight: boolean, room: number): Fitted {
  const { big, sentence, wholeSentence } = face;
  if (sentence.includes('\n')) return fitPoster(pen, sentence, room);
  const numbered = tight ? { ...TYPES.sentence, size: TIGHT.sentence } : TYPES.sentence;
  const type: TextType = big ? numbered : TYPES.headline;
  const leasts = wholeSentence ? ([...type.leasts, 48, 40] as const) : type.leasts;
  return fit(pen, { ...type, leasts }, sentence, INNER);
}

function drawNumberCard(pen: Pen, face: CardFace, top: number, bottom: number) {
  const { rows, line, big, score } = face;
  let y = bottom - REST;
  const tight = rows.length > 0 || line !== null;
  if (line) y = drawLine(pen, line, y) - GAP;
  if (rows.length > 0) y = drawRows(pen, rows, y) - GAP;
  const detailType = tight ? { ...TYPES.detail, lines: 1 as const } : TYPES.detail;
  const detail = fit(pen, detailType, face.detail, INNER);
  if (detail.lines.length > 0) {
    y -= heightOf(detail);
    write(pen, detail, fromLeft, y);
    y -= DETAIL_GAP;
  }
  if (score) {
    const under = fit(pen, TYPES.sentence, score, INNER);
    y -= heightOf(under);
    write(pen, under, fromLeft, y);
    y -= DETAIL_GAP;
  }
  const sentence = fitSentence(pen, face, tight, y - top - BIG_GAP);
  y -= heightOf(sentence);
  write(pen, sentence, fromLeft, y);
  if (big) drawBig(pen, face, tight ? TIGHT.big : TYPES.big.size, top + BIG_GAP, y - GAP);
}

/** `portrait`: the photo, or the initials that stand there without one. Only the cover of a recap draws it. */
export function drawCard(
  ctx: CanvasRenderingContext2D,
  face: CardFace,
  inks: CardInks,
  faces: { display: string; body: string },
  portrait: HTMLImageElement | string = '',
): PlacedText[] {
  const pen: Pen = { ctx, fonts: faces, placed: [] };
  const { fill, ink } = GROUND_INKS[face.ground];
  ctx.fillStyle = inks[fill];
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  ctx.fillStyle = inks[ink];
  ctx.strokeStyle = inks[ink];
  const top = drawKicker(pen, face);
  const bottom = drawFoot(pen, face);
  if (face.portrait) {
    const disc = drawCoverWords(pen, face, top, bottom);
    drawPortrait(pen, portrait, disc, { shade: inks.foreground, ink: inks[ink] });
  } else {
    drawNumberCard(pen, face, top, bottom);
  }
  return pen.placed;
}
