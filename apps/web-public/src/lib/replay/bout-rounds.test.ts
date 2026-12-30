import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import type { ExchangeRow } from '@myclash/ui';
import { describe, expect, it } from 'vitest';
import { currentLine, foughtRounds, type BoutRows, type RoundSnapshot } from './bout-rounds';

/** The rounds of a finished bout (rulings 1954, 1957, 1967). Léa Fontaine is red, Marc Petit blue. */
type Side = 'red' | 'blue';

/** The hits of a bout, one string for each round: "RRB" is red, red, blue; "D" a double. One point each. */
function hitsOf(...rounds: string[]): ExchangeRow[] {
  return rounds
    .flatMap((hits, at) => [...hits].map((who) => ({ who, round: at + 1 })))
    .map(({ who, round }, at) => ({
      id: `x${at + 1}`,
      sequence: at + 1,
      type: who === 'D' ? 'double' : 'clean',
      voided: false,
      occurredAt: `2026-12-26T10:00:${String(at).padStart(2, '0')}Z`,
      clockTimeMs: null,
      scoringSide: who === 'D' ? null : who === 'R' ? 'red' : 'blue',
      scoreDelta: who === 'D' ? null : 1,
      defenderDelta: null,
      round_number: round,
    }));
}

const closed = (
  round: number,
  [redScore, blueScore]: [number, number],
  winnerColor: Side | null,
  endReason: RoundSnapshot['endReason'] = 'first_to_points',
): RoundSnapshot => ({ round, redScore, blueScore, winnerColor, endReason });

const format = (over: Partial<MatchFormatConfig> = {}): MatchFormatConfig => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  ...over,
});

/** A series: the round it stands on is its last closed one, and the board that round's. */
function series(
  exchanges: ExchangeRow[],
  roundsJson: RoundSnapshot[],
  over: Partial<BoutRows> = {},
): BoutRows {
  const last = roundsJson.at(-1)!;
  return {
    exchanges,
    penalties: [],
    corrections: [],
    redSideId: 'reg-lea',
    blueSideId: 'reg-marc',
    matchFormat: format(),
    phaseType: 'pool',
    roundsRun: true,
    currentRound: last.round,
    endReason: 'first_to_points',
    roundsJson,
    redScore: last.redScore,
    blueScore: last.blueScore,
    ...over,
  };
}

/** Each round in one line: its number, where its line ends, if that is right, and the rounds won. */
const told = (rows: BoutRows) =>
  foughtRounds(rows).map(({ round, series: { points }, endsRight, winsAfter }) => {
    const { red, blue } = points.at(-1)!;
    return `${round}: ${red}-${blue} ${endsRight ? 'right' : 'WRONG'}, ${winsAfter.red}-${winsAfter.blue}`;
  });

describe('a best of 3', () => {
  it('won 2–0 has two rounds', () => {
    const rows = series(hitsOf('RRB', 'RR'), [closed(1, [2, 1], 'red'), closed(2, [2, 0], 'red')]);
    expect(told(rows)).toEqual(['1: 2-1 right, 1-0', '2: 2-0 right, 2-0']);
  });

  it('won 2–1 has three, the deciding one once, though its snapshot and the bout both name it', () => {
    const rows = series(hitsOf('RRB', 'BB', 'RBR'), [
      closed(1, [2, 1], 'red'),
      closed(2, [0, 2], 'blue'),
      closed(3, [2, 1], 'red'),
    ]);
    expect(told(rows)).toEqual(['1: 2-1 right, 1-0', '2: 0-2 right, 1-1', '3: 2-1 right, 2-1']);
    const numbers = foughtRounds(rows).map((one) => one.series.points.map(({ number }) => number));
    expect(numbers).toEqual([
      [0, 1, 2, 3],
      [0, 4, 5],
      [0, 6, 7, 8],
    ]);
    expect(currentLine(rows)).toEqual(foughtRounds(rows)[2]!.series);
  });

  it('stopped in round 2 holds that round open: no snapshot, and the board is the bout’s', () => {
    const rows = series(hitsOf('RR', 'B'), [closed(1, [2, 0], 'red')], {
      currentRound: 2,
      endReason: 'black_card',
      redScore: 0,
      blueScore: 1,
    });
    expect(told(rows)).toEqual(['1: 2-0 right, 1-0', '2: 0-1 right, 1-0']);
    expect(foughtRounds(rows)[1]!.closed).toBeNull();
  });
});

describe('a series of duels', () => {
  it('a drawn duel is won by nobody', () => {
    const rows = series(hitsOf('RB', 'R'), [
      closed(1, [1, 1], null, 'time_limit'),
      closed(2, [1, 0], 'red', 'time_limit'),
    ]);
    expect(told(rows)).toEqual(['1: 1-1 right, 0-0', '2: 1-0 right, 1-0']);
  });

  it('a lost duel is the other team’s, on the points of its own sheet', () => {
    const rows = series(hitsOf('RR', 'B'), [
      closed(1, [2, 0], 'blue', 'duel_lost'),
      closed(2, [0, 1], 'blue'),
    ]);
    expect(told(rows)).toEqual(['1: 2-0 right, 0-1', '2: 0-1 right, 0-2']);
  });

  it('a duel that nobody fought is there, with no hit: its line is a start alone', () => {
    const rows = series(hitsOf('', 'B'), [
      closed(1, [0, 0], 'red', 'duel_lost'),
      closed(2, [0, 1], 'blue'),
    ]);
    expect(told(rows)).toEqual(['1: 0-0 right, 1-0', '2: 0-1 right, 1-1']);
    expect(foughtRounds(rows)[0]!.series.points).toHaveLength(1);
  });

  it('the extra duel comes last', () => {
    const rows = series(hitsOf('R', 'B', 'R'), [
      closed(1, [1, 0], 'red'),
      closed(2, [0, 1], 'blue'),
      closed(3, [1, 0], 'red'),
    ]);
    expect(told(rows).at(-1)).toBe('3: 1-0 right, 2-1');
  });

  it('snapshots in another order are read in the order of the duels', () => {
    const rows = series(hitsOf('R', 'B'), [closed(2, [0, 1], 'blue'), closed(1, [1, 0], 'red')], {
      currentRound: 2,
      redScore: 0,
      blueScore: 1,
    });
    expect(told(rows)).toEqual(['1: 1-0 right, 1-0', '2: 0-1 right, 1-1']);
  });
});

describe('a round ends as its own snapshot says', () => {
  // The series ran out of rounds, so the bout's reason says nothing of the doubles.
  const spent = { endReason: 'rounds_spent' };

  it('by its doubles, as a loss for both or as a draw: 0–0, in the middle or last', () => {
    for (const reason of ['max_doubles', 'max_doubles_draw'] as const) {
      const wiped = (round: number) => closed(round, [0, 0], null, reason);
      const rounds = [wiped(1), closed(2, [1, 0], 'red'), wiped(3)];
      const rows = series(hitsOf('RD', 'R', 'BD'), rounds, spent);
      expect(told(rows)).toEqual(['1: 0-0 right, 0-0', '2: 1-0 right, 1-0', '3: 0-0 right, 1-0']);
      expect(foughtRounds(rows)[0]!.series.doubleLoss).toBe(reason === 'max_doubles');
    }
  });

  it('by its doubles with the result kept: its leader wins it, and its points stay', () => {
    const rows = series(hitsOf('RRD', 'RR'), [
      closed(1, [2, 0], 'red', 'max_doubles_result_stands'),
      closed(2, [2, 0], 'red'),
    ]);
    expect(told(rows)[0]).toBe('1: 2-0 right, 1-0');
  });

  it('the bout’s reason is never read for a round before the last, and is for a last one with none', () => {
    const rounds = [closed(1, [1, 0], 'red', null), closed(2, [0, 0], null, null)];
    const rows = series(hitsOf('R', 'BD'), rounds, { endReason: 'max_doubles' });
    expect(told(rows)).toEqual(['1: 1-0 right, 1-0', '2: 0-0 right, 1-0']);
  });
});

describe('a round whose line and score disagree', () => {
  const rounds = [closed(1, [2, 1], 'red'), closed(2, [2, 0], 'red')];

  it('its snapshot says another score: that round alone is wrong', () => {
    const rows = series(hitsOf('RB', 'RR'), rounds);
    expect(told(rows)).toEqual(['1: 1-1 WRONG, 1-0', '2: 2-0 right, 2-0']);
  });

  it('the board of the bout was put by hand: the last round is wrong, though its snapshot agrees', () => {
    const rows = series(hitsOf('RRB', 'RR'), rounds, { redScore: 5 });
    expect(told(rows)).toEqual(['1: 2-1 right, 1-0', '2: 2-0 WRONG, 2-0']);
  });
});

describe('a bout of one round', () => {
  const one = (hits: string, board: [number, number], over: Partial<BoutRows> = {}): BoutRows => ({
    ...series(hitsOf(hits), [closed(1, board, null)]),
    roundsRun: false,
    roundsJson: null,
    ...over,
  });

  it('is one round with no snapshot and no round won', () => {
    expect(told(one('RRB', [2, 1]))).toEqual(['1: 2-1 right, 0-0']);
    expect(foughtRounds(one('RRB', [2, 1]))[0]!.closed).toBeNull();
    expect(told(one('RRB', [3, 1]))).toEqual(['1: 2-1 WRONG, 0-0']);
  });

  it('that its doubles ended, as a loss for both or as a draw, ends on 0–0', () => {
    for (const endReason of ['max_doubles', 'max_doubles_draw'])
      expect(told(one('RRD', [0, 0], { endReason }))).toEqual(['1: 0-0 right, 0-0']);
  });

  it('that counts down goes from the cap to its board', () => {
    const matchFormat = format({ scoringDirection: 'reverse_zero_loses', pointCap: 3 });
    expect(told(one('RRB', [2, 1], { matchFormat }))).toEqual(['1: 2-1 right, 0-0']);
  });

  it('scored by venues: each won venue is one point, and the venues spent end it', () => {
    const matchFormat = format({ scoringUnit: 'venues' });
    const rows = one('RRBD', [2, 1], { matchFormat, endReason: 'venue_limit' });
    expect(told(rows)).toEqual(['1: 2-1 right, 0-0']);
  });

  it('under survivor: the board is the points, whichever team went out', () => {
    const matchFormat = format({ teamSwap: { count: 'points', every: 2, who: 'own' } });
    const rows = one('BRR', [2, 1], { matchFormat, endReason: 'team_out' });
    expect(told(rows)).toEqual(['1: 2-1 right, 0-0']);
  });
});
