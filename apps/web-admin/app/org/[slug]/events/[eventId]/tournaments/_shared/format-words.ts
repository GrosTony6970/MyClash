import {
  phaseTypesOf,
  type PhaseType,
  type PoolRound,
  type PoolRoundState,
  type RankingCard,
  type RoundCut,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import type { ApiFailure } from '@myclash/api-client';
import { conflictReason } from '@/lib/named-refusal';
import { isPhaseType } from '@/lib/phase-not-in-format';

/**
 * The format form's pure half (S2 part 2, Task 15): a change of the number of rounds, and the parts
 * the Tournament no longer lets change, read from its pool rounds (`GET …/pool-rounds`). The server
 * refuses the same (`formatColumnOfSave`, 0313): the form only says it before the Save.
 */

export const ROUND_CHOICES: readonly PoolRound[] = [1, 2, 3];
export const RANKING_CARDS: readonly RankingCard[] = ['last-round', 'stage-first', 'score-first'];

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

/** The phases a Tournament has, as `GET /tournaments/:id` answers them (`phase_types`, `bracket`). */
export interface PhasesNow {
  types: PhaseType[];
  bracket: { id: string; type: PhaseType; started: boolean } | null;
}

/** Why a format cannot be picked now (S3; decision 19, ruling 66). */
export type ClosedReason = 'has_pools' | 'has_swiss' | 'bracket_started' | 'below_rounds';

export const CLOSED_KEYS: Record<ClosedReason, string> = {
  has_pools: 'organizer.tournaments.formatCards.closed.hasPools',
  has_swiss: 'organizer.tournaments.formatCards.closed.hasSwiss',
  bracket_started: 'organizer.tournaments.formatCards.closed.bracketStarted',
  below_rounds: 'organizer.tournaments.poolRounds.refusal.belowRounds',
};

/**
 * Why `candidate` cannot be picked now, or null. A phase that exists stays in the format (decision
 * 19): Pools and Swiss close the formats without them. A bracket closes another ending once a bout
 * of it started; before that it stays open, and the save deletes it after a confirm (ruling 66,
 * `bracketToDelete`). A format has at least the pool rounds the Tournament has. The API refuses the
 * same (`format_drops_phase`, `format_below_rounds`): the screen only says it first.
 */
export function closedWhy(
  candidate: TournamentFormat,
  phases: PhasesNow,
  fewestRounds: PoolRound,
): ClosedReason | null {
  const runs = phaseTypesOf(candidate);
  const dropped = phases.types.filter((type) => !runs.includes(type));
  if (dropped.includes('pool')) return 'has_pools';
  if (dropped.includes('swiss')) return 'has_swiss';
  if (dropped.length > 0 && phases.bracket?.started) return 'bracket_started';
  return candidate.poolRounds < fewestRounds ? 'below_rounds' : null;
}

/**
 * The phases after a save refused `format_drops_phase` (the review of S3, finding 4): the phase
 * another organiser made since the tab read them, and for a bracket its id and whether a bout of it
 * started. A started one then closes the cards that drop it; one not started is offered to delete
 * at the next Save (ruling 66). Any other answer leaves the phases as they are.
 */
export function phasesAfterRefusal(phases: PhasesNow, r: ApiFailure): PhasesNow {
  if (conflictReason(r) !== 'format_drops_phase' || r.kind !== 'http') return phases;
  const { phase, phaseId, started } = r.details ?? {};
  if (!isPhaseType(phase)) return phases;
  const types = phases.types.includes(phase) ? phases.types : [...phases.types, phase];
  const bracket =
    typeof phaseId === 'string' && typeof started === 'boolean'
      ? { id: phaseId, type: phase, started }
      : phases.bracket;
  return { types, bracket };
}

/** The bracket a save of `format` deletes first (ruling 66): one not started that it drops. */
export function bracketToDelete(format: TournamentFormat, phases: PhasesNow) {
  const { bracket } = phases;
  return bracket && !bracket.started && !phaseTypesOf(format).includes(bracket.type)
    ? bracket
    : null;
}

/**
 * Two formats alike: the Save sends the format only when it changed. A damaged stored one (null,
 * ruling 69) is like none, so any format replaces it.
 */
export const sameFormat = (a: TournamentFormat, b: TournamentFormat | null): boolean =>
  b !== null && JSON.stringify(a) === JSON.stringify(b);
