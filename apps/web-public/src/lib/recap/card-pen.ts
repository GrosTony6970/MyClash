/**
 * The pen of the recap's cards: a text fitted in its type and written on the canvas. Which types there are, and where
 * each text stands, is `draw-card.ts`'s.
 */
import { fitWhole, type FittedText, type WidthOf } from './text-box';

/** Where a line of text stands, for the tests: its box, not its ink. */
export interface PlacedText {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextType {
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

export interface Pen {
  ctx: CanvasRenderingContext2D;
  fonts: { display: string; body: string };
  placed: PlacedText[];
}

export type Fitted = FittedText & { type: TextType };

/** In the middle of a line, both faces stand this far under its centre, in parts of their size. */
export const BASELINE = 0.36;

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

export const widthIn =
  (pen: Pen, type: TextType): WidthOf =>
  (text, size) => {
    setType(pen, type, size);
    return pen.ctx.measureText(text).width * ENLARGED;
  };

/** A line that breaks after a " · " leaves it away: the break parts the two things already. */
export const fit = (pen: Pen, type: TextType, text: string, width: number): Fitted => {
  const { lines, size } = fitWhole(text, { ...type, width }, type.leasts, widthIn(pen, type));
  return { lines: lines.map((line) => line.replace(/ ·$/, '')), size, type };
};

export const heightOf = ({ lines, size, type }: Fitted) => lines.length * size * type.leading;

/** `place`: the left edge of a line, from its width. */
export function write(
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
