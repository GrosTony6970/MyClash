/**
 * The steps of a replay: a finished bout, hit after hit (rulings 1954 to 1957, 1966). A duel is a round
 * here, as everywhere. Every number is read from the lines of `foughtRounds`: nothing here scores, and
 * nothing here is stored. Pure.
 */
import { resolveMatchWinner, type SeriesPlan } from '@myclash/types';
import { givenUp } from '@myclash/types/was-fought';
import { isPublicResult, type FoughtRound } from './bout-rounds';

/** Two numbers of a bout. Each reader says whose comes first. */
export type Pair = readonly [number, number];

/** A bout as its page holds it, beside its lines. It counts up or down as its line says (`reverse`). */
export interface FinishedBout {
  status: string;
  hiddenFromPublic: boolean;
  startedAt: string | null;
  endReason: string | null;
  redSideId: string | null;
  blueSideId: string | null;
  /** The stored winner: it can have the lower score, so no score names it. */
  winnerSideId: string | null;
  redRoundWins: number;
  blueRoundWins: number;
  plan: SeriesPlan;
}

/** `wins`: the rounds won so far, red's first. `number`: the hit's in the list, 0 for the start of a round. */
export type ReplayStep =
  | { kind: 'point'; round: number; number: number; red: number; blue: number; wins: Pair }
  | { kind: 'rest'; round: number; wins: Pair };

export const winnerOf = (bout: FinishedBout): 'red' | 'blue' | null => resolveMatchWinner(bout);

/** Two values of a bout, the winner's first. In a draw red's, the side the page draws first (1962). */
export const winnerFirst = <Value>(
  bout: FinishedBout,
  { red, blue }: { red: Value; blue: Value },
): readonly [Value, Value] => (winnerOf(bout) === 'blue' ? [blue, red] : [red, blue]);

/**
 * Do the lines tell this bout's result (1956, 1957)? The one answer for the button, the story and the
 * line of the picture. Two events at least: one alone is no replay.
 */
export function canPlay(bout: FinishedBout, rounds: readonly FoughtRound[]): boolean {
  if (!isPublicResult(bout) || givenUp(bout.endReason)) return false;
  const events = rounds.reduce((sum, { series }) => sum + series.points.length - 1, 0);
  const won = rounds.at(-1)?.winsAfter;
  return (
    events >= 2 &&
    rounds.every(({ endsRight }) => endsRight) &&
    won?.red === bout.redRoundWins &&
    won.blue === bout.blueRoundWins
  );
}

/**
 * Null: this bout does not play. Each round goes from its start to its last hit, and a rest follows it,
 * where its win is counted. The last round has a rest in a series of duels alone, on the duels won, as
 * the page prints them; without one, its last hit counts the win. So the last step is the page's result.
 */
export function replayStepsOf(
  bout: FinishedBout,
  rounds: readonly FoughtRound[],
): ReplayStep[] | null {
  if (!canPlay(bout, rounds)) return null;
  let before: Pair = [0, 0];
  return rounds.flatMap(({ round, series: { points }, winsAfter }, at) => {
    const after: Pair = [winsAfter.red, winsAfter.blue];
    const rests = at < rounds.length - 1 || bout.plan.duels;
    const steps = points.map(({ number, red, blue }, i): ReplayStep => {
      const wins = !rests && i === points.length - 1 ? after : before;
      return { kind: 'point', round, number, red, blue, wins };
    });
    before = after;
    return rests ? [...steps, { kind: 'rest', round, wins: after }] : steps;
  });
}

const BEAT_MS = 800;
const LONGEST_MS = 15_000;
/** How many beats a step stays: a rest is a beat and a half (1966). */
export const beatsOf = (step: ReplayStep): number => (step.kind === 'rest' ? 1.5 : 1);

/** The length of one beat, in ms: a long bout goes faster, and never passes 15 seconds (1955). */
export const beatOf = (steps: readonly ReplayStep[]): number =>
  Math.min(BEAT_MS, LONGEST_MS / steps.reduce((sum, step) => sum + beatsOf(step), 0));
