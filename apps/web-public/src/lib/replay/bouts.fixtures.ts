/**
 * Finished bouts for the tests of the replay and its story, written as the hits that were fought. Léa
 * Fontaine is red, Marc Petit blue. Each test says its board by hand: nothing here adds up a score.
 */
import { DEFAULT_MATCH_FORMAT_CONFIG, type SeriesPlan } from '@myclash/types';
import type { ExchangeRow, Penalty } from '@myclash/ui';
import { foughtRounds, type BoutRows, type FoughtRound, type RoundSnapshot } from './bout-rounds';
import type { FinishedBout } from './steps';
import type { PrintedBout } from './story';

export const LEA = 'reg-lea';
export const MARC = 'reg-marc';
const SIDE = { r: 'red', b: 'blue' } as const;

/**
 * The rows of a bout, one string for each round. "r2": red hits for 2. "r2/1": red hits for 2, and blue's
 * afterblow gives blue 1. "x": a double. "n": no exchange. "cb1": a card costs blue 1 point. "+cb1": the
 * same, at the very time of the row before it.
 */
function rowsOf(rounds: readonly string[]): { exchanges: ExchangeRow[]; penalties: Penalty[] } {
  const exchanges: ExchangeRow[] = [];
  const penalties: Penalty[] = [];
  let sequence = 0;
  let second = 0;
  rounds.forEach((hits, at) => {
    for (const word of hits.split(' ').filter(Boolean)) {
      sequence += 1;
      if (!word.startsWith('+')) second += 1;
      const time = new Date(Date.UTC(2026, 11, 26, 10, 0, second)).toISOString();
      const own = { id: `row${sequence}`, sequence, voided: false, round_number: at + 1 };
      const [, card, side, points, answer] = /^\+?(c?)([rb]?)(\d*)(?:\/(\d+))?/u.exec(word)!;
      const color = side ? SIDE[side as 'r' | 'b'] : null;
      if (card) {
        penalties.push({
          ...own,
          registration_id: color === 'red' ? LEA : MARC,
          team_id: null,
          card: 'yellow',
          source: 'ruleset',
          short_name: null,
          reason: null,
          score_delta: 0 - Number(points),
          causes_match_forfeit: false,
          occurred_at: time,
          clock_time_ms: null,
        });
        continue;
      }
      const struck = answer ? 'afterblow' : 'clean';
      exchanges.push({
        ...own,
        type: color ? struck : word.endsWith('x') ? 'double' : 'no_exchange',
        occurredAt: time,
        clockTimeMs: null,
        scoringSide: color,
        scoreDelta: color ? Number(points) : null,
        defenderDelta: answer ? Number(answer) : null,
      });
    }
  });
  return { exchanges, penalties };
}

export type Over = Partial<BoutRows & FinishedBout>;
type Bout = [bout: PrintedBout, rounds: FoughtRound[]];

const leader = ([red, blue]: readonly [number, number]) =>
  red > blue ? LEA : blue > red ? MARC : null;

function finished(hits: readonly string[], own: Over & Pick<FinishedBout, 'plan'>): Bout {
  const all = {
    ...rowsOf(hits),
    corrections: [],
    redSideId: LEA,
    blueSideId: MARC,
    matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
    phaseType: 'pool' as const,
    roundsRun: false,
    currentRound: 1,
    roundsJson: null,
    redScore: 0,
    blueScore: 0,
    status: 'completed',
    hiddenFromPublic: false,
    startedAt: '2026-12-26T10:00:00Z',
    endReason: 'first_to_points',
    winnerSideId: null,
    redRoundWins: 0,
    blueRoundWins: 0,
    ...own,
  };
  return [all, foughtRounds(all)];
}

export const ONE_ROUND: SeriesPlan = { rounds: 1, fightAll: false, extra: false, duels: false };
export const BEST_OF_3: SeriesPlan = { ...ONE_ROUND, rounds: 3 };
export const THREE_DUELS: SeriesPlan = { rounds: 3, fightAll: true, extra: true, duels: true };

/** A bout of one round and its board. The leader wins it, unless `over` says who does. */
export const bout = (hits: string, board: readonly [number, number], over: Over = {}): Bout =>
  finished([hits], {
    plan: ONE_ROUND,
    redScore: board[0],
    blueScore: board[1],
    winnerSideId: leader(board),
    ...over,
  });

/** One round of a series: its hits, its board, who won it. */
type Round = readonly [
  hits: string,
  board: readonly [number, number],
  winner: RoundSnapshot['winnerColor'],
  endReason?: RoundSnapshot['endReason'],
];

/** A series, each round closed. The side with more rounds wins it, unless `over` says who does. */
export function series(rounds: readonly Round[], over: Over = {}): Bout {
  const won = (side: 'red' | 'blue') => rounds.filter(([, , winner]) => winner === side).length;
  const [, board] = rounds.at(-1)!;
  return finished(
    rounds.map(([hits]) => hits),
    {
      plan: BEST_OF_3,
      roundsRun: true,
      currentRound: rounds.length,
      roundsJson: rounds.map(([, score, winnerColor, endReason = 'first_to_points'], at) => ({
        round: at + 1,
        redScore: score[0],
        blueScore: score[1],
        winnerColor,
        endReason,
      })),
      redScore: board[0],
      blueScore: board[1],
      redRoundWins: won('red'),
      blueRoundWins: won('blue'),
      winnerSideId: leader([won('red'), won('blue')]),
      ...over,
    },
  );
}
