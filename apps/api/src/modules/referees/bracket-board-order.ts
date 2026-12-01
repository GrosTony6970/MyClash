/**
 * The board's bracket units in the order the bracket runs. Auto-assign fills the units in the
 * order it is handed them (`referee-assigner.ts`), so that order decides who gets the first
 * crews. The bouts are read page after page by id (ruling 1138), and an id is random: read in
 * that order, a late bout could take a referee an early one needed.
 *
 * So: the earliest start first, a bout with no time last; then the bracket round and its place
 * in it, a bout with no bracket place (made by hand) last; then the id, so two equal bouts keep
 * one order.
 */
export interface BracketOrderUnit {
  bracketRound?: number;
  bracketPosition?: number;
  matches: ReadonlyArray<{ id: string; scheduledAt: string | null }>;
}

/** A start as a number, or undefined for a bout with no time (or one that does not parse). */
const startOf = (unit: BracketOrderUnit): number | undefined => {
  const at = unit.matches[0]?.scheduledAt;
  const ms = at ? Date.parse(at) : Number.NaN;
  return Number.isNaN(ms) ? undefined : ms;
};

/** Ascending, with a missing value last. */
function missingLast<V extends number | string>(a: V | undefined, b: V | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  return a < b ? -1 : 1;
}

const byBracketOrder = (a: BracketOrderUnit, b: BracketOrderUnit): number =>
  missingLast(startOf(a), startOf(b)) ||
  missingLast(a.bracketRound, b.bracketRound) ||
  missingLast(a.bracketPosition, b.bracketPosition) ||
  missingLast(a.matches[0]?.id, b.matches[0]?.id);

export function inBracketOrder<T extends BracketOrderUnit>(units: readonly T[]): T[] {
  return [...units].sort(byBracketOrder);
}
