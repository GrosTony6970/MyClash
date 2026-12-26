/**
 * Which bouts of a bracket each bout waits for.
 *
 * A bracket slot says where its two sides come from in words: `winner of R1P2`, `loser of WBR1P1`.
 * The advancement matches the same words (`bracket-refs.ts`), so both read one spelling.
 *
 * Pure: the caller reads the slots.
 */
import { buildSelfRef, type PhaseConfig } from '../phases/bracket-refs';

/** Where a bout sits in its bracket, and the words that name its two sources. */
export interface BracketCoords {
  round: number;
  position: number;
  sourceARef: string | null;
  sourceBRef: string | null;
}

export interface FeederSlot extends BracketCoords {
  matchId: string;
}

/** A bracket phase: its type and its `config_json`. */
export interface BracketShape {
  type: string;
  config: PhaseConfig;
}

/**
 * Bout id → the bouts of `slots` whose winner or loser takes one of its sides, each named once. A
 * feeder that is not in `slots` is left out: the finals bar holds the final alone.
 */
export function feedersOf(
  slots: readonly FeederSlot[],
  shape: BracketShape,
): Map<string, string[]> {
  const bySource = new Map<string, string>();
  for (const slot of slots) {
    const ref = buildSelfRef(slot.round, slot.position, shape.type, shape.config);
    bySource.set(`winner of ${ref}`, slot.matchId);
    bySource.set(`loser of ${ref}`, slot.matchId);
  }
  return new Map(
    slots.map((slot) => {
      const feeders = [slot.sourceARef, slot.sourceBRef].flatMap((source) => {
        const feeder = source === null ? undefined : bySource.get(source);
        return feeder === undefined ? [] : [feeder];
      });
      return [slot.matchId, [...new Set(feeders)]];
    }),
  );
}

/** `feedersOf` over the bouts of one bracket as they are stored. */
export function feedersInBracket(
  bouts: ReadonlyArray<{ id: string; bracket_slot_id: string | null }>,
  coords: ReadonlyMap<string, BracketCoords>,
  shape: BracketShape | undefined,
): Map<string, string[]> {
  if (!shape) return new Map();
  return feedersOf(
    bouts.flatMap((bout) => {
      const at = bout.bracket_slot_id ? coords.get(bout.bracket_slot_id) : undefined;
      return at ? [{ matchId: bout.id, ...at }] : [];
    }),
    shape,
  );
}

/** The bouts that feed the group and are not in it. */
export function feedersOutside<T extends { id: string }>(
  group: ReadonlySet<string>,
  feeders: ReadonlyMap<string, readonly string[]>,
  bouts: readonly T[],
): T[] {
  const fed = new Set([...group].flatMap((id) => feeders.get(id) ?? []));
  return bouts.filter((bout) => fed.has(bout.id) && !group.has(bout.id));
}

/**
 * The double-elim round split, so the branch grouping spreads only the winners bracket. Null/null
 * for a single elimination, and for a phase whose config predates the split being recorded.
 */
export function roundSplit(shape: BracketShape | undefined): {
  wbRounds: number | null;
  lbRounds: number | null;
} {
  if (shape?.type !== 'double_elim') return { wbRounds: null, lbRounds: null };
  return { wbRounds: shape.config.wbRounds ?? null, lbRounds: shape.config.lbRounds ?? null };
}
