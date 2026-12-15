/**
 * tournament-format.ts — a Tournament's format: its pool rounds, who goes on after each round, and
 * the ranking card (S2 part 2, `tournaments.format_json`, migration 0313).
 *
 * A Tournament with no stored format has one pool round: every Tournament made by a script, the
 * assistant or MCP stays as it was. The format is never part of the ruleset config, which is hashed
 * and frozen per bout. The words come from `@myclash/rules`, where the ranking over the rounds is
 * written in them. The Zod schema of a save is the API's (`events/tournament-format.ts`), pinned to
 * this interface: this subpath holds no Zod, so a screen can import it.
 */
import type { PoolRound, RankingCard, RoundCut } from '@myclash/rules/pad';

export type { GoOnBy, PoolRound, RankingCard, RoundCut } from '@myclash/rules/pad';

export interface TournamentFormat {
  poolRounds: PoolRound;
  /** One per round but the last: `cuts[0]` is after round 1. */
  cuts: RoundCut[];
  ranking: RankingCard;
}

/** The format of a Tournament that stores none: one round, nobody cut. */
export const ONE_ROUND: TournamentFormat = Object.freeze({
  poolRounds: 1,
  cuts: [],
  ranking: 'last-round',
}) as TournamentFormat;

const ROUNDS: readonly unknown[] = [1, 2, 3];
const CARDS: readonly unknown[] = ['last-round', 'stage-first', 'score-first'];
const WAYS: readonly unknown[] = ['overall', 'by-pool-place'];

const isCut = (cut: unknown): cut is RoundCut => {
  if (typeof cut !== 'object' || cut === null) return false;
  const { goOn, by } = cut as Record<string, unknown>;
  return (goOn === null || Number.isInteger(goOn)) && WAYS.includes(by);
};

/**
 * The stored value as a format. Null is `ONE_ROUND`. A value that is no format THROWS: the database
 * checks only its number of rounds, and a reader that guessed would rank by a card nobody chose.
 */
export function tournamentFormatOf(stored: unknown): TournamentFormat {
  if (stored === null || stored === undefined) return ONE_ROUND;
  const value = stored as Partial<Record<keyof TournamentFormat, unknown>>;
  const fits =
    typeof stored === 'object' &&
    ROUNDS.includes(value.poolRounds) &&
    CARDS.includes(value.ranking) &&
    Array.isArray(value.cuts) &&
    value.cuts.length === (value.poolRounds as number) - 1 &&
    value.cuts.every(isCut);
  if (!fits)
    throw new Error(`The stored Tournament format is no format: ${JSON.stringify(stored)}`);
  return stored as TournamentFormat;
}

/**
 * The order of a phase in a list or an export: rounds 1 to 3, Swiss 4, bracket 5. A Pool phase with
 * no round (an archive made before 0313) is round 1. The stored `sort_order` gives a Swiss phase and
 * a bracket the same number, so it orders nothing.
 */
export function phaseOrderOf(phase: { type: string; round?: number | null }): number {
  if (phase.type === 'pool') return phase.round ?? 1;
  return phase.type === 'swiss' ? 4 : 5;
}
