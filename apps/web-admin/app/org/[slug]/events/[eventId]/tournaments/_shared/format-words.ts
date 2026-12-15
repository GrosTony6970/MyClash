import type {
  PoolRound,
  PoolRoundState,
  RankingCard,
  RoundCut,
  TournamentFormat,
} from '@myclash/types/tournament-format';

/**
 * The format form's pure half (S2 part 2, Task 15): a change of the number of rounds, and the parts
 * the Tournament no longer lets change, read from its pool rounds (`GET …/pool-rounds`). The server
 * refuses the same (`formatColumnOfSave`, 0313): the form only says it before the Save.
 */

export const ROUND_CHOICES: readonly PoolRound[] = [1, 2, 3];
export const RANKING_CARDS: readonly RankingCard[] = ['last-round', 'stage-first', 'score-first'];

const OPEN_CUT: RoundCut = { goOn: null, by: 'overall', tiers: null };

/** The format with `rounds` pool rounds: the cuts it keeps, a new one open to everyone. */
export function withRounds(format: TournamentFormat, rounds: PoolRound): TournamentFormat {
  const cuts = Array.from({ length: rounds - 1 }, (_, at) => format.cuts[at] ?? OPEN_CUT);
  return { ...format, poolRounds: rounds, cuts };
}

/** The format with the cut after round `after` changed. */
export function withCut(
  format: TournamentFormat,
  after: number,
  change: Partial<RoundCut>,
): TournamentFormat {
  const cuts = format.cuts.map((cut, at) => (at === after - 1 ? { ...cut, ...change } : cut));
  return { ...format, cuts };
}

/** "24" → 24; "" → null (everyone goes on); anything else → undefined (not a number). */
export function goOnOf(typed: string): number | null | undefined {
  const text = typed.trim();
  if (text === '') return null;
  if (!/^\d+$/.test(text)) return undefined;
  return Number(text);
}

/** What the Tournament no longer lets change, and why. */
export interface ClosedParts {
  /** The fewest rounds the format may have: the Tournament has the rounds up to it already. */
  fewestRounds: PoolRound;
  /** For each cut after round `n` (index n - 1): closed once round n + 1 is drawn. */
  cutClosed: boolean[];
  /** Closed once a bout of round 2 started (spec, call 8). */
  cardClosed: boolean;
}

export function closedParts(states: readonly PoolRoundState[]): ClosedParts {
  const made = states.filter((state) => state.state !== 'missing').map((state) => state.round);
  const drawn = (round: number) => states.some((s) => s.round === round && s.state === 'drawn');
  return {
    fewestRounds: Math.max(1, ...made) as PoolRound,
    cutClosed: [drawn(2), drawn(3)],
    cardClosed: states.some((state) => state.round === 2 && state.started),
  };
}

/** Two formats alike: the Save sends the format only when it changed. */
export const sameFormat = (a: TournamentFormat, b: TournamentFormat): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
