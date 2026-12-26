/** Where does each child of a re-ranked list glide from? Pure: `glide-paint.ts` reads the page. */

export interface Point {
  x: number;
  y: number;
}

export interface GlideInput {
  armed: boolean;
  /** Armed at the paint before. */
  wasArmed: boolean;
  /** The layout places after the paint before. */
  before: ReadonlyMap<string, Point>;
  /** The layout places now. */
  after: ReadonlyMap<string, Point>;
  /** The current offset of a child that is still gliding. */
  inFlight: ReadonlyMap<string, Point>;
  /** When a child came or went: draw the list still, or glide those that stay. */
  onSetChange: 'still' | 'survivors';
}

/** Under this, in pixels, nobody sees a move. */
const LEAST_MOVE = 0.5;

/** The offset that each child starts from. A child that is absent does not move. */
export function glideMoves(input: GlideInput): Map<string, Point> {
  const { armed, wasArmed, before, after, inFlight, onSetChange } = input;
  const moves = new Map<string, Point>();
  // Armed at the paint before too: the first landed read is drawn still (call O).
  if (!armed || !wasArmed) return moves;
  const sameSet = before.size === after.size && [...after.keys()].every((id) => before.has(id));
  if (!sameSet && onSetChange === 'still') return moves;

  for (const [id, now] of after) {
    const was = before.get(id);
    if (!was) continue;
    const offset = inFlight.get(id) ?? { x: 0, y: 0 };
    const move = { x: was.x + offset.x - now.x, y: was.y + offset.y - now.y };
    if (Math.abs(move.x) >= LEAST_MOVE || Math.abs(move.y) >= LEAST_MOVE) moves.set(id, move);
  }
  return moves;
}
