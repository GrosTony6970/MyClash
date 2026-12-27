/**
 * Who goes where after a pool round with levels (S2 part 3, Task 3; spec "Levels (S2b)", decisions
 * 10, 26, 27, 29, 58; plan calls 2, 3, 4): into the next step's Upper Pools (or the bracket), and
 * into its Lower Pools. Each read is one `whoGoesOn` over the WHOLE order, with every Fighter
 * outside its set added to `out`: Fighters cut earlier stay in the order, so two level Fighters
 * are still level across them, and "by Pool place" closes the places of those taken up.
 *
 * The parts, in order:
 * - the round has no levels (`back` null): the next step from all;
 * - places only: from the Upper Fighters alone;
 * - seats S: the Upper Fighters for `goOn − S`, then the best Lower Fighters for the rest; seats
 *   one level cannot fill go to the other (call 4);
 * - one common table: from all, in the common order;
 * - then the next step's Lower level, from those no part took: Upper left first, then Lower left
 *   (with no levels, or one common table, all at once).
 * Ties are decided line by line (call 3): a part with a tie and no pick stops the read; its ties
 * wait for their pick, and later parts are not read. A bracket's fill asks who is level first, then reads with `wait: false`.
 */
import type { GoOnBy, PoolTier, WayBack } from '../pool-rounds';
import {
  whoGoesOn,
  type GoOn,
  type GoOnOrderRow,
  type PoolPlaceRow,
  type RoundTie,
} from './who-goes-on';

export interface StepInput {
  /** The WHOLE ranking after the round (levels counted); Fighters not in the round are in `out`. */
  order: ReadonlyArray<GoOnOrderRow & { tier?: PoolTier }>;
  /** The same rows as one table (`tiers: false`); read only with `back.way === 'common'`. */
  commonOrder: readonly GoOnOrderRow[];
  /** Every Pool of the round: a part's Fighters are found by `out`, and an emptied Pool counts for none. */
  byPool: ReadonlyArray<{ poolId: string; rows: readonly PoolPlaceRow[] }>;
  /** The way back of the levels the round was drawn with; null: the round has no levels. */
  back: WayBack | null;
  /** The next step: its Upper level (or the bracket's seats), how, and its Lower level (absent: none). */
  next: { goOn: number | null; by: GoOnBy; lower?: number | null };
  out: ReadonlySet<string>;
  /** One pick per part read, in part order; a part without a tie takes `[]`. */
  picks?: ReadonlyArray<readonly string[]>;
  /** False: never wait; a tie takes the order (`provisional`). */
  wait?: boolean;
}

export interface StepPart {
  into: PoolTier;
  from: PoolTier | 'all';
  goOn: GoOn;
}

export interface StepField {
  /** Into the next round (its Upper level when it has one), or the bracket; in order. */
  upper: string[];
  /** Into the next round's Lower level; [] without one. */
  lower: string[];
  /** The part whose ties wait for a pick, its index in `picks`; null when none waits. */
  waiting: { part: number; into: PoolTier; ties: RoundTie[] } | null;
  /** The parts read, in order, for the cut lines. */
  parts: StepPart[];
}

/** One read to make: from which Fighters, into which level, how many (null: all of them). */
interface Ask {
  into: PoolTier;
  from: PoolTier | 'all';
  goOn: number | null;
  common: boolean;
}

export function stepField(input: StepInput): StepField {
  const field: StepField = { upper: [], lower: [], waiting: null, parts: [] };
  const taken = new Set<string>();
  for (const ask of upperAsks(input)) {
    if (!readPart(input, ask, field, taken)) return emptied(field);
  }
  if (input.next.lower === undefined) return field;
  for (const ask of lowerAsks(input, taken)) {
    if (!readPart(input, ask, field, taken)) return emptied(field);
  }
  return field;
}

/** While a tie waits, nobody is placed yet. */
const emptied = (field: StepField): StepField => ({ ...field, upper: [], lower: [] });

/** The Fighters of the round still in, of one level or all. */
function stillIn(input: StepInput, from: PoolTier | 'all', taken: ReadonlySet<string>): string[] {
  return input.order
    .filter((row) => !input.out.has(row.entrantId) && !taken.has(row.entrantId))
    .filter((row) => from === 'all' || row.tier === from)
    .map((row) => row.entrantId);
}

function upperAsks(input: StepInput): Ask[] {
  const goOn = input.next.goOn;
  const back = input.back;
  const ask = (from: PoolTier | 'all', n: number | null, common = false): Ask => ({
    into: 'upper',
    from,
    goOn: n,
    common,
  });
  if (back === null) return [ask('all', goOn)];
  if (back.way === 'places') return [ask('upper', goOn)];
  if (back.way === 'common') return [ask('all', goOn, true)];
  const upperIn = stillIn(input, 'upper', new Set()).length;
  const lowerIn = stillIn(input, 'lower', new Set()).length;
  if (goOn === null) return [ask('upper', null), ask('lower', Math.min(back.seats, lowerIn))];
  // Seats one level cannot fill go to the other (call 4).
  const lowerSeats = Math.min(lowerIn, Math.max(Math.min(back.seats, lowerIn), goOn - upperIn));
  return [ask('upper', goOn - lowerSeats), ask('lower', lowerSeats)];
}

function lowerAsks(input: StepInput, taken: ReadonlySet<string>): Ask[] {
  const lower = input.next.lower ?? null;
  const ask = (from: PoolTier | 'all', n: number | null, common = false): Ask => ({
    into: 'lower',
    from,
    goOn: n,
    common,
  });
  if (input.back === null) return [ask('all', lower)];
  if (input.back.way === 'common') return [ask('all', lower, true)];
  const upperLeft = stillIn(input, 'upper', taken).length;
  if (lower === null) return [ask('upper', null), ask('lower', null)];
  const fromUpper = Math.min(lower, upperLeft);
  return [ask('upper', fromUpper), ask('lower', lower - fromUpper)];
}

/** One part: its read, its Fighters taken; false when its ties wait for a pick. */
function readPart(input: StepInput, ask: Ask, field: StepField, taken: Set<string>): boolean {
  if (ask.goOn === 0) return true;
  const index = field.parts.length;
  const pick = input.picks?.[index];
  const goOn = readOne(input, ask, taken, pick);
  field.parts.push({ into: ask.into, from: ask.from, goOn });
  const waits = goOn.ties.length > 0 && pick === undefined;
  if (waits && input.wait !== false) {
    field.waiting = { part: index, into: ask.into, ties: goOn.ties };
    return false;
  }
  const ids = waits ? goOn.provisional : goOn.entrantIds;
  for (const id of ids) taken.add(id);
  field[ask.into].push(...ids);
  return true;
}

/** One `whoGoesOn` over the whole order, everyone outside the part's set out. */
function readOne(
  input: StepInput,
  ask: Ask,
  taken: ReadonlySet<string>,
  pick: readonly string[] | undefined,
): GoOn {
  const mine = new Set(stillIn(input, ask.from, taken));
  const out = new Set(input.order.map((row) => row.entrantId).filter((id) => !mine.has(id)));
  return whoGoesOn({
    order: ask.common ? input.commonOrder : input.order,
    byPool: input.byPool,
    cut: { goOn: ask.goOn, by: input.next.by, tiers: null },
    out,
    ...(pick === undefined ? {} : { pick }),
  });
}
