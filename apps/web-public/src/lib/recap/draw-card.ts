/**
 * One card of a recap on a canvas of 1080 × 1350: the approved look, "the poster" (rulings 1903, 1920). One flat
 * colour, and a number that fills it. The sizes are the mockup's: 1% of the card's width is 10.8 pixels here.
 *
 * A card is built from its foot up, so that the number takes the room that the words leave. It knows no React and
 * no network, and each text goes through `fitWhole`: none leaves its box.
 */
import type { CardFace } from './card-face';
import { fitWhole, type FittedText, type WidthOf } from './text-box';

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

/** Where a line of text stands, for the tests: its box, not its ink. */
export interface PlacedText {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface TextType {
  face: 'display' | 'body';
  weight: number;
  size: number;
  /** The smallest size, then the smaller ones that a text takes before it is cut. */
  leasts: readonly [number, ...number[]];
  /** The height of a line, in parts of its size. */
  leading: number;
  lines: 1 | 2;
  /** The room between two letters, in parts of the size. A browser that cannot set it draws them a little wider. */
  tracking?: number;
}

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

/** With rows or a line under it, the number and its sentence are smaller. */
const TIGHT = { big: 410, sentence: 82 };
const ROW_HEIGHT = 104;
const FOUR_ROWS_HEIGHT = 88;
const LINE_HEIGHT = 270;
/** The other side's line is fainter than hers, and still seen. */
export const OTHER_LINE_ALPHA = 0.6;

/** "th" is this part of its number, and its letters start as high. */
const SUFFIX_PART = 0.4;
const SUFFIX_GAP = 0.024;

const PORTRAIT = 605;
/** The portrait runs out of the card on the right. */
const PORTRAIT_OUT = 65;
/** The highest that the name stands, when the words under it leave the room. */
const NAME_TOP = 831;

interface Pen {
  ctx: CanvasRenderingContext2D;
  fonts: { display: string; body: string };
  placed: PlacedText[];
}

type Fitted = FittedText & { type: TextType };

/** In the middle of a line, both faces stand this far under its centre, in parts of their size. */
const BASELINE = 0.36;

/**
 * The display face draws finer strokes in a larger type (`opsz`), and this picture is looked at a third as wide, on a
 * phone or in a chat. So each text is set in a third of its size and enlarged: it keeps the strokes of the mockup.
 */
const ENLARGED = 3;

function setType({ ctx, fonts }: Pen, { face, weight, tracking = 0 }: TextType, size: number) {
  const set = size / ENLARGED;
  ctx.font = `${weight} ${set}px ${fonts[face]}`;
  ctx.letterSpacing = `${tracking * set}px`;
}

const widthIn =
  (pen: Pen, type: TextType): WidthOf =>
  (text, size) => {
    setType(pen, type, size);
    return pen.ctx.measureText(text).width * ENLARGED;
  };

const fit = (pen: Pen, type: TextType, text: string, width: number): Fitted => ({
  ...fitWhole(text, { ...type, width }, type.leasts, widthIn(pen, type)),
  type,
});

const heightOf = ({ lines, size, type }: Fitted) => lines.length * size * type.leading;

/** `place`: the left edge of a line, from its width. */
function write(
  pen: Pen,
  { lines, size, type }: Fitted,
  place: (width: number) => number,
  top: number,
) {
  const height = size * type.leading;
  for (const [at, text] of lines.entries()) {
    const y = top + at * height;
    const width = widthIn(pen, type)(text, size);
    const x = place(width);
    const baseline = y + height / 2 + BASELINE * size;
    pen.ctx.save();
    pen.ctx.scale(ENLARGED, ENLARGED);
    pen.ctx.fillText(text, x / ENLARGED, baseline / ENLARGED);
    pen.ctx.restore();
    pen.placed.push({ text, x, y, width, height });
  }
}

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
  const height = rows.length > 2 ? FOUR_ROWS_HEIGHT : ROW_HEIGHT;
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

/** Her score and the other one, a step at each event, hers on top and with a dot at its end. */
function drawLine({ ctx }: Pen, { hers, other }: NonNullable<CardFace['line']>, bottom: number) {
  const dot = 17;
  const top = bottom - LINE_HEIGHT;
  const [low, high] = [Math.min(...hers, ...other), Math.max(...hers, ...other)];
  const x = (at: number) => EDGE + (at * (INNER - 2 * dot)) / (hers.length - 1);
  const y = (score: number) =>
    bottom - dot - ((score - low) * (LINE_HEIGHT - 2 * dot)) / (high - low);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const { scores, width, alpha } of [
    { scores: other, width: 8, alpha: OTHER_LINE_ALPHA },
    { scores: hers, width: 15, alpha: 1 },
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
  ctx.arc(x(hers.length - 1), y(hers.at(-1) ?? low), dot, 0, 2 * Math.PI);
  ctx.fill();
  return top;
}

/** As large as the room lets it be, its suffix included. Its foot stands on `bottom`. */
function drawBig(pen: Pen, { big, suffix }: CardFace, most: number, top: number, bottom: number) {
  const size = Math.min(most, (bottom - top) / TYPES.big.leading);
  const digitsIn = widthIn(pen, TYPES.big);
  const suffixIn = widthIn(pen, TYPES.suffix);
  const taken: WidthOf = (text, at) =>
    digitsIn(text, at) + (suffix ? SUFFIX_GAP * at + suffixIn(suffix, SUFFIX_PART * at) : 0);
  const least = Math.min(TYPES.big.leasts[0], size);
  const box = { width: CARD_WIDTH - 2 * BIG_EDGE, lines: 1, size } as const;
  const number: Fitted = { ...fitWhole(big, box, [least], taken), type: TYPES.big };
  const y = bottom - heightOf(number);
  write(pen, number, () => BIG_EDGE, y);
  const after = BIG_EDGE + digitsIn(big, number.size) + SUFFIX_GAP * number.size;
  const raised: Fitted = {
    lines: suffix ? [suffix] : [],
    size: SUFFIX_PART * number.size,
    type: TYPES.suffix,
  };
  write(pen, raised, () => after, y);
}

function drawNumberCard(pen: Pen, face: CardFace, top: number, bottom: number) {
  const { rows, line, big } = face;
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
  const numbered = tight ? { ...TYPES.sentence, size: TIGHT.sentence } : TYPES.sentence;
  const sentence = fit(pen, big ? numbered : TYPES.headline, face.sentence, INNER);
  y -= heightOf(sentence);
  write(pen, sentence, fromLeft, y);
  if (big) drawBig(pen, face, tight ? TIGHT.big : TYPES.big.size, top + BIG_GAP, y - GAP);
}

/** `portrait`: the photo, or the initials that stand there without one. Only the cover draws it. */
export function drawCard(
  ctx: CanvasRenderingContext2D,
  face: CardFace,
  inks: CardInks,
  faces: { display: string; body: string },
  portrait: HTMLImageElement | string,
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
