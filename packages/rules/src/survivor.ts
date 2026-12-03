/**
 * Survivor: a swap rule where each Fighter may take N points, and a team whose every Fighter has
 * taken N has lost the Match (docs/HIERARCHY.md, Survivor; slice 3 plan, calls 18-20).
 *
 * ── Imports one way ─────────────────────────────────────────────────────────
 * This file needs no value of `./match-format`, and must never import one: `match-format.ts`
 * asks this file (`roundOutcome` → `teamOutOutcome` → `teamIsOut`), and the package builds as
 * CommonJS, where two files that require each other read each other half-built. So
 * `teamOutOutcome`, which needs `leadingColor`, `chainAllowsLevelEnd` and the phase's best-of,
 * lives in `match-format.ts`, beside `survivorInForce`. Pinned by `survivor.imports.test.ts`.
 */
import type { Exchange, SurvivorSide } from './domain';
import type { MatchFormatConfig, ScoringDirection, ScoringUnit } from './match-format';

type SwapRule = NonNullable<MatchFormatConfig['teamSwap']>;

/**
 * The keys of a format survivor reads. A stored format may be partial: the screens pass a form
 * and the fork a stored format raw. An absent best-of is 1, an absent unit is points, an absent
 * direction counts up: the engine's defaults.
 *
 * `who` names `'own'` here, ahead of the rule's own type, which learns it with the schema
 * (slice 3 plan, S4): until then no stored format can hold it.
 */
export interface SurvivorFormat {
  teamSwap?: Omit<SwapRule, 'who'> & { who: SwapRule['who'] | 'own' };
  bestOf?: Partial<MatchFormatConfig['bestOf']>;
  scoringUnit?: ScoringUnit;
  scoringDirection?: ScoringDirection;
}

/** Why survivor cannot be played with the rest of the format (rulings 1231, 1286). */
export interface SurvivorRefusal {
  code: 'survivor_with_best_of' | 'survivor_with_venues' | 'survivor_counting_down';
}

/** Does the format hold survivor's rule ("each team on its own")? Legal or not. */
export function isSurvivorRule(format: SurvivorFormat): boolean {
  return format.teamSwap?.who === 'own';
}

/**
 * Why `format`'s survivor rule cannot be played; null when it can, or the format holds another
 * rule or none. The one owner of survivor's legality: best-of above 1 in any phase, venues, and a
 * score that counts down from the cap are refused. A clock that counts down is not (ruling 1286).
 */
export function survivorRefusal(format: SurvivorFormat): SurvivorRefusal | null {
  if (!isSurvivorRule(format)) return null;
  if (Object.values(format.bestOf ?? {}).some((n) => (n ?? 1) > 1)) {
    return { code: 'survivor_with_best_of' };
  }
  if (format.scoringUnit === 'venues') return { code: 'survivor_with_venues' };
  if (format.scoringDirection === 'reverse_zero_loses') return { code: 'survivor_counting_down' };
  return null;
}

/**
 * One Exchange as survivor reads it: what each side GAINED on it (`exchangeDeltas` under the
 * bout's afterblow mode) and the number stamped on each side.
 */
export type TakenRow = { red: number; blue: number } & Pick<
  Exchange,
  'redPosition' | 'bluePosition'
>;

/**
 * The points each team side took: what the OTHER side gained on each Exchange, counted on the
 * number stamped on the side that took it. A double or an afterblow takes from each side what the
 * other gained. Cards never count: a card is not an Exchange (call 19).
 *
 * A number above the side's size counts with no number (call 20). With no size (`null`, said out
 * loud), every stamped number counts as itself: none is "above the size".
 */
export function pointsTaken<Size extends number | null>(
  rows: readonly TakenRow[],
  sizes: { red: Size; blue: Size },
): { red: SurvivorSide<Size>; blue: SurvivorSide<Size> } {
  const red: SurvivorSide<Size> = { size: sizes.red, byNumber: {}, unnumbered: 0 };
  const blue: SurvivorSide<Size> = { size: sizes.blue, byNumber: {}, unnumbered: 0 };
  for (const row of rows) {
    take(red, row.redPosition, row.blue);
    take(blue, row.bluePosition, row.red);
  }
  return { red, blue };
}

/** Adds `points` the side took, on its number, or with no number. A side that took 0 adds no key. */
function take(
  side: SurvivorSide<number | null>,
  position: number | null | undefined,
  points: number,
) {
  if (points <= 0) return;
  if (position == null || (side.size !== null && position > side.size)) {
    side.unnumbered += points;
    return;
  }
  side.byNumber[position] = (side.byNumber[position] ?? 0) + points;
}

/**
 * Is this team side out, with N points (`every`) to each Fighter? Out = the points each number 1
 * to size took, each counted up to N, plus the points taken with no number, reach size × N
 * (ruling 1234). All stamped: every Slot has taken N. None stamped: size × N in total. No "does
 * the team have names?" read, which would move when a roster is edited after the bout.
 */
export function teamIsOut(side: SurvivorSide, every: number): boolean {
  let counted = side.unnumbered;
  for (let n = 1; n <= side.size; n += 1) counted += Math.min(side.byNumber[n] ?? 0, every);
  return counted >= side.size * every;
}
