/**
 * What the picture of a finished bout tells (rulings 1957 to 1962): one sentence worked out from the
 * score, the line, or the scores of the rounds. Kinds and numbers only: the words are the reader's.
 *
 * The story speaks of the winner's bout and never of a fault. The winner is the stored one, and its
 * number comes first in each Pair. Pure.
 */
import { runsRounds } from '@myclash/types';
import { givenUp, wasFought } from '@myclash/types/was-fought';
import type { BoutFlowSeries } from '@myclash/ui';
import { isPublicResult, type FoughtRound } from './bout-rounds';
import { canPlay, winnerOf, type FinishedBout, type Pair } from './steps';

export type Story =
  | { kind: 'comeback'; from: Pair; to: Pair; unit: 'points' | 'rounds' | 'duels' }
  | { kind: 'lastHit' }
  | { kind: 'leadChanges'; count: number }
  | { kind: 'aheadFromStart' };

/** The winner's number first. In a draw red's, the side the page draws first (1962). */
const winnerFirst =
  (bout: FinishedBout) =>
  ({ red, blue }: { red: number; blue: number }): Pair =>
    winnerOf(bout) === 'blue' ? [blue, red] : [red, blue];

const behind = ([own, other]: Pair): number => other - own;

/**
 * Where the winner was furthest behind; the last such score, when there are two. Only a score that `to` can
 * follow with no number falling, and with none below 0: only a card does that, and no sentence tells a card
 * (1959). The winner's own number needs no upper limit: above its last one, beside a loser's that did not
 * fall, it is ahead. `to` always stays, so the list is never empty.
 */
const furthestBehind = (scores: readonly Pair[], to: Pair): Pair =>
  scores
    .filter(([own, other]) => own >= 0 && other <= to[1])
    .reduce((worst, one) => (behind(one) >= behind(worst) ? one : worst));

/** A bout of rounds tells its rounds, and nothing of its hits: one round behind is enough (1961). */
function storyOfRounds(bout: FinishedBout, wins: readonly Pair[], to: Pair): Story | null {
  const from = furthestBehind(wins, to);
  if (behind(from) < 1) return null;
  return { kind: 'comeback', from, to, unit: bout.plan.duels ? 'duels' : 'rounds' };
}

/** The first that is true (1960). `scores`: the board after each point, the winner's number first. */
function storyOfPoints(line: BoutFlowSeries, scores: readonly Pair[], to: Pair): Story | null {
  const from = furthestBehind(scores, to);
  const enough = Math.max(2, to[0] / 3);
  if (!line.reverse && behind(from) >= enough) {
    return { kind: 'comeback', from, to, unit: 'points' };
  }
  // The winner is ahead at the end. So a hit from a level score gave the winner the points, whoever struck
  // first: in an afterblow both sides can score. A card that breaks the tie is no hit.
  if (line.points.at(-1)!.kind === 'exchange' && behind(scores.at(-2)!) === 0) {
    return { kind: 'lastHit' };
  }
  if (line.leadChanges >= 3) return { kind: 'leadChanges', count: line.leadChanges };
  const start = line.points[0]!;
  const first = line.points.findIndex(({ red, blue }) => red !== start.red || blue !== start.blue);
  const aheadSince = scores.slice(first).every((score) => behind(score) < 0);
  return line.points[first]!.kind === 'exchange' && aheadSince ? { kind: 'aheadFromStart' } : null;
}

/** Null: no story. The picture then has the line and the score. */
export function storyOf(bout: FinishedBout, rounds: readonly FoughtRound[]): Story | null {
  if (!winnerOf(bout) || !canPlay(bout, rounds)) return null;
  const inRounds = runsRounds(bout.plan);
  const line = rounds[0]!.series;
  const scores = (inRounds ? rounds.map(({ winsAfter }) => winsAfter) : line.points).map(
    winnerFirst(bout),
  );
  const to = scores.at(-1)!;
  // A winner on the lower or the same score has no story, nor has a bout whose loser has nothing (1959):
  // cards can put a score below 0.
  if (behind(to) >= 0 || to[1] <= 0) return null;
  return inRounds ? storyOfRounds(bout, scores, to) : storyOfPoints(line, scores, to);
}

/** A bout with the board that its page prints. */
export type PrintedBout = FinishedBout & { redScore: number; blueScore: number };

/** The result that the picture prints: the points, or in a bout of rounds or duels those that were won. */
export const printedResultOf = (bout: PrintedBout): { red: number; blue: number } =>
  runsRounds(bout.plan)
    ? { red: bout.redRoundWins, blue: bout.blueRoundWins }
    : { red: bout.redScore, blue: bout.blueScore };

/** Given up with nothing won yet: a "0–0" with a winner would tell nothing but that somebody gave up (1959). */
function stoppedAtNothing(bout: PrintedBout): boolean {
  const { red, blue } = printedResultOf(bout);
  return givenUp(bout.endReason) && red === 0 && blue === 0;
}

export interface BoutPicture {
  kind: 'story' | 'score';
  story: Story | null;
  /** Null: the picture has no line. */
  line: BoutFlowSeries | null;
  /** The scores of the rounds, in order, when they stand where the line would. The winner's number first. */
  rows: Pair[];
}

/**
 * Null: no picture (1958), nor for a bout given up at 0–0. `names`: as the page READ them, an unread one empty; never the words "Red" and
 * "Blue" that the page prints in their place.
 *
 * A bout given up after its Start, and one whose result was put by hand, have the score alone.
 */
export function pictureOf(
  bout: PrintedBout,
  rounds: readonly FoughtRound[],
  names: { red: string; blue: string },
): BoutPicture | null {
  const fought = wasFought({ started_at: bout.startedAt, end_reason: bout.endReason });
  // `isDoubleLossBout` of @myclash/rules owns this fact. It is not in the client's door, for the weight.
  const doubleLoss = bout.endReason === 'max_doubles';
  if (!isPublicResult(bout) || !fought || doubleLoss || !names.red || !names.blue) return null;
  if (stoppedAtNothing(bout)) return null;

  const story = storyOf(bout, rounds);
  const told = { kind: story ? 'story' : 'score', story } as const;
  if (!canPlay(bout, rounds)) return { ...told, line: null, rows: [] };
  const last = rounds.at(-1)!;
  if (!runsRounds(bout.plan)) return { ...told, line: last.series, rows: [] };
  // The last round's line, when the winner won it (1961) and its line shows it: a duel lost by a ruling
  // keeps its own points, and one that nobody fought has none.
  const ends = rounds.map(({ series }) => winnerFirst(bout)(series.points.at(-1)!));
  const winner = winnerOf(bout);
  const shown = winner && last.closed?.winnerColor === winner && behind(ends.at(-1)!) < 0;
  return shown ? { ...told, line: last.series, rows: [] } : { ...told, line: null, rows: ends };
}
