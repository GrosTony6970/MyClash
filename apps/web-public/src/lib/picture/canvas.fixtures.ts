/** A canvas that notes what is drawn on it, for the tests of `drawCard`. */
import type { PlacedText } from './card-pen';
import type { CardInks } from './draw-card';

export const INKS: CardInks = {
  accent: 'the accent',
  accentForeground: 'the ink on the accent',
  foreground: 'the foreground',
  background: 'the background',
  gold: 'the gold',
};
export const FACES = { display: 'Display, system-ui', body: 'Body, system-ui' };
export const [WIDTH, HEIGHT, EDGE] = [1080, 1350, 64];
/** Where every text ends at the latest. On the left the number alone hangs out, to `EDGE`. */
export const RIGHT = WIDTH - 86;

type Call = { does: string; fill: string; font: string; lineWidth: number; args: unknown[] };

/** A context that notes each call with the ink, the type and the pen of that moment. A letter is `em` as wide as its type. */
export function recorder(em = 0.55) {
  const calls: Call[] = [];
  const state = { fillStyle: '', font: '', letterSpacing: '0px', lineWidth: 0 };
  // A text is set in a third of its size, and enlarged.
  const sizeNow = () => Number(/([\d.]+)px/.exec(state.font)?.[1]);
  const widthOf = (text: string) =>
    [...text].length * (em * sizeNow() + Number.parseFloat(state.letterSpacing));
  const ctx = new Proxy(state, {
    get: (target, name: string) => {
      if (name === 'measureText') return (text: string) => ({ width: widthOf(text) });
      if (name in target) return target[name as keyof typeof state];
      return (...args: unknown[]) =>
        calls.push({ ...state, does: name, fill: state.fillStyle, args });
    },
  }) as unknown as CanvasRenderingContext2D;
  const named = (does: string) => calls.filter((call) => call.does === does);
  return { ctx, calls, named };
}

/** Two lines that follow each other share a rounding of the sum, and no more. */
const ROUNDING = 0.01;
const overlap = (one: PlacedText, other: PlacedText) =>
  one.x < other.x + other.width &&
  other.x < one.x + one.width &&
  one.y < other.y + other.height - ROUNDING &&
  other.y < one.y + one.height - ROUNDING;

/** Each two texts whose boxes share some room. */
export const touching = (placed: PlacedText[]) =>
  placed.flatMap((one, at) =>
    placed.slice(at + 1).flatMap((other) => (overlap(one, other) ? [[one, other]] : [])),
  );
