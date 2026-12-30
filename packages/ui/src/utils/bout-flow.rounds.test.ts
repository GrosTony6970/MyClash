import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_FORMAT_CONFIG } from '@myclash/types';
import type { MatchFormatConfig, TournamentScoringConfig } from '@myclash/types';
import { BOUT_FLOW_STYLES, boutFlowGeometry } from '../components/bout-flow-geometry';
import type { ExchangeRow, Penalty } from '../types/match-events';
import { buildBoutFlow, roundEndReason } from './bout-flow';
import { buildUnifiedTimeline } from './exchange-timeline';

/** The line of one round (ruling 1967): its numbers are the list's, and it ends as its round did. */
const at = (n: number) => `2026-12-26T10:00:${String(n).padStart(2, '0')}.000Z`;
const hit = (
  sequence: number,
  round_number: number,
  over: Partial<ExchangeRow> = {},
): ExchangeRow => ({
  id: `x${sequence}`,
  sequence,
  type: 'clean',
  voided: false,
  occurredAt: at(sequence),
  clockTimeMs: null,
  scoringSide: 'red',
  scoreDelta: 1,
  defenderDelta: null,
  round_number,
  ...over,
});
const double = { type: 'double' as const, scoringSide: null, scoreDelta: null };
const card = (sequence: number, round_number: number, over: Partial<Penalty> = {}): Penalty => ({
  id: `p${sequence}`,
  sequence,
  registration_id: 'reg-marc',
  team_id: null,
  card: 'yellow',
  source: 'ruleset',
  short_name: 'Card',
  reason: null,
  score_delta: -1,
  causes_match_forfeit: false,
  voided: false,
  occurred_at: at(sequence),
  clock_time_ms: null,
  round_number,
  ...over,
});

const sides = { redSideId: 'reg-lea', blueSideId: 'reg-marc' };
const build = (over: Partial<Parameters<typeof buildBoutFlow>[0]> = {}) =>
  buildBoutFlow({
    corrections: [],
    exchanges: [],
    penalties: [],
    ...sides,
    matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
    phaseType: 'pool',
    roundsRun: true,
    ...over,
  });
const numbers = (line: ReturnType<typeof build>) => line.points.map(({ number }) => number);
const end = (line: ReturnType<typeof build>) => {
  const { red, blue } = line.points.at(-1)!;
  return `${red}-${blue}`;
};

// Round 1: hits 1 and 2, a voided one, a card. Round 2: hits 4 and 5, a card between them.
const exchanges = [hit(1, 1), hit(2, 1), hit(3, 1, { voided: true }), hit(5, 2), hit(7, 2)];
const penalties = [card(4, 1), card(6, 2)];

describe('the numbers of a round', () => {
  it('go on from the round before, and each is the number of the same row in the list', () => {
    const one = build({ exchanges, penalties, currentRound: 1 });
    const two = build({ exchanges, penalties, currentRound: 2 });
    expect(numbers(one)).toEqual([0, 1, 2, 3]);
    expect(numbers(two)).toEqual([0, 4, 5, 6]);

    const list = buildUnifiedTimeline({
      corrections: [],
      exchanges,
      penalties,
      protests: [],
      redName: 'Léa Fontaine',
      blueName: 'Marc Petit',
      ...sides,
      t: (key) => key,
      config: {} as TournamentScoringConfig,
    });
    const inRoundTwo = list.filter(({ rawId }) => ['x5', 'p6', 'x7'].includes(rawId));
    expect(inRoundTwo.map(({ number }) => number).reverse()).toEqual([4, 5, 6]);
  });

  it('a bout of one round counts from 1, its round numbers unread', () => {
    expect(numbers(build({ exchanges, penalties, roundsRun: false }))).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
  });
});

describe('the axis of a round', () => {
  const ticks = (currentRound: number) =>
    boutFlowGeometry(
      build({ exchanges, penalties, currentRound }),
      BOUT_FLOW_STYLES.page,
      String,
    ).ticks.map(({ label }) => label);

  it('marks the first number drawn and the last', () => {
    expect(ticks(1)).toEqual(['1', '3']);
    expect(ticks(2)).toEqual(['4', '6']);
  });
});

describe('a round, or a whole bout, that its doubles ended', () => {
  const hits = [hit(1, 1), hit(2, 1), hit(3, 1, double)];
  for (const roundsRun of [true, false]) {
    const what = roundsRun ? 'a round' : 'a whole bout';
    it(`${what}, as a loss for both: 0–0, and it says "double loss"`, () => {
      const line = build({ exchanges: hits, roundsRun, endReason: 'max_doubles' });
      expect([end(line), line.doubleLoss]).toEqual(['0-0', true]);
      // The points earned are drawn up to the last double.
      expect(line.points[2]).toMatchObject({ red: 2, blue: 0 });
    });

    it(`${what}, as a draw: 0–0 too, and no word of a loss`, () => {
      const line = build({ exchanges: hits, roundsRun, endReason: 'max_doubles_draw' });
      expect([end(line), line.doubleLoss]).toEqual(['0-0', false]);
    });

    it(`${what} whose result stands keeps its points`, () => {
      const line = build({ exchanges: hits, roundsRun, endReason: 'max_doubles_result_stands' });
      expect([end(line), line.doubleLoss]).toEqual(['2-0', false]);
    });
  }

  // The scorer wipes the hits, then adds the cards (`applyPenaltyDeltas`): the board reads 0 – -1.
  it('keeps what a card cost: the limit wipes the hits alone', () => {
    const cards = [card(2, 1)];
    const args = { exchanges: [hit(1, 1), hit(3, 1, double)], penalties: cards };
    expect(end(build({ ...args, endReason: 'max_doubles' }))).toBe('0--1');
    expect(end(build({ ...args, endReason: 'max_doubles_draw' }))).toBe('0--1');
  });

  // A finished bout still takes a card: only a bout nobody started refuses one (`assertBoutTakes`).
  it('is wiped at its last double, whatever is written after it', () => {
    const args = {
      exchanges: [hit(1, 1), hit(2, 1, double), hit(3, 1), hit(4, 1, double)],
      penalties: [card(5, 1)],
    };
    for (const endReason of ['max_doubles', 'max_doubles_draw']) {
      const boards = build({ ...args, endReason }).points.map(({ red, blue }) => `${red}/${blue}`);
      expect(boards).toEqual(['0/0', '1/0', '1/0', '2/0', '0/0', '0/-1']);
    }
  });

  // The bout's row can reach the TV or the pad before its last double does.
  it('with no double in its rows yet, is wiped at its last row alone', () => {
    const args = { exchanges: [hit(1, 1), hit(2, 1)], endReason: 'max_doubles' };
    const boards = build(args).points.map(({ red, blue }) => `${red}/${blue}`);
    expect(boards).toEqual(['0/0', '1/0', '0/0']);
  });

  it('a bout that counts down falls to 0–0 as well', () => {
    const matchFormat: MatchFormatConfig = {
      ...DEFAULT_MATCH_FORMAT_CONFIG,
      scoringDirection: 'reverse_zero_loses',
      pointCap: 5,
    };
    const line = build({ exchanges: hits, matchFormat, endReason: 'max_doubles_draw' });
    expect(line.points.map(({ red, blue }) => `${red}-${blue}`)).toEqual([
      '5-5',
      '5-4',
      '5-3',
      '0-0',
    ]);
  });
});

describe('why the drawn round ended', () => {
  const closed = [
    { round: 1, redScore: 5, blueScore: 2, winnerColor: 'red', endReason: 'first_to_points' },
    { round: 2, redScore: 0, blueScore: 0, winnerColor: null, endReason: 'max_doubles_draw' },
    { round: 3, redScore: 1, blueScore: 0, winnerColor: 'red', endReason: null },
  ];

  it('is its own snapshot’s reason, whatever the bout’s is', () => {
    expect(roundEndReason(closed, 2, 'rounds_spent')).toBe('max_doubles_draw');
    expect(roundEndReason(closed, 1, 'max_doubles')).toBe('first_to_points');
  });

  it('is the bout’s when the round holds none, and in a bout with no closed round', () => {
    expect(roundEndReason(closed, 3, 'time_limit')).toBe('time_limit');
    expect(roundEndReason(closed, 4, 'forfeit')).toBe('forfeit');
    expect(roundEndReason(null, 1, 'max_doubles')).toBe('max_doubles');
    expect(roundEndReason(undefined, 1, null)).toBeNull();
  });
});
