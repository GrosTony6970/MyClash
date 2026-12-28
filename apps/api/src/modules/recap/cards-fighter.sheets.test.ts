/**
 * What the Exchanges of her bouts give to the cards of a Fighter: the line of the score, the best number (ruling
 * 1916). She is the red side unless the case says so.
 */
import { applyScoringDirection } from '@myclash/rules';
import { TF_v1_1_0_0 } from '@myclash/rulesets';
import type { RecapScoreLine } from '@myclash/types/recap';
import { describe, expect, it } from 'vitest';
import { afterblowModeOf, boutRulesOf } from '../matches/bout-rules';
import { scoredMatchFormat } from '../matches/scored-match-format';
import { bestNumberOf, herBoutsOf, scoreLineOf, sheetOf, winsOf } from './cards-fighter';
import { asBlue, fought, hit, LONGSWORD, rules, SABRE } from './fighter.fixtures';
import type { HerBoutRow, HitRow, PenaltyRow } from './fighter-reads';
import { bestWinOf } from './pick-cards';

const ENTRIES = [LONGSWORD, SABRE];

const sheetsOf = (bouts: ReturnType<typeof herBoutsOf>, hits: HitRow[]) =>
  new Map(
    bouts.map((bout) => {
      const copy = boutRulesOf(bout.row);
      const pricing = {
        matchFormat: scoredMatchFormat(copy.rulesetConfig, TF_v1_1_0_0),
        afterblowMode: afterblowModeOf(copy),
      };
      const own = hits.filter(({ match_id }) => match_id === bout.id);
      return [bout.id, sheetOf(bout, own, pricing)] as const;
    }),
  );

describe('the line of the score', () => {
  const lineOf = (row: HerBoutRow, hits: HitRow[], cards: PenaltyRow[] = []) => {
    const [bout] = herBoutsOf(ENTRIES, [row]);
    return scoreLineOf(bout!, sheetsOf([bout!], hits).get(bout!.id)!, cards);
  };
  const card = (entryId: string, score_delta: number): PenaltyRow => ({
    id: 'c-1',
    registration_id: entryId,
    sequence: 9,
    occurred_at: '2026-12-26T09:09:00Z',
    score_delta,
  });
  /** Where `buildBoutFlow` (packages/ui) ends: what was earned, then the direction, then the cards. */
  const endOf = (line: RecapScoreLine | null) => {
    const earned = { red: 0, blue: 0 };
    for (const { scoringSide, scoreDelta, defenderDelta } of line!.exchanges) {
      if (!scoringSide) continue;
      earned[scoringSide] += scoreDelta ?? 0;
      earned[scoringSide === 'red' ? 'blue' : 'red'] += defenderDelta ?? 0;
    }
    const score = applyScoringDirection(line!.matchFormat, earned.red, earned.blue);
    const cards = { red: 0, blue: 0 };
    for (const { side, scoreDelta } of line!.penalties) cards[side] += scoreDelta;
    return [score.redScore + cards.red, score.blueScore + cards.blue];
  };

  const deductive = [
    hit(1, { type: 'afterblow', first_strike_value: 3, afterblow_value: 1 }),
    hit(2, { first_strike_value: 2 }),
    hit(3, { type: 'double', first_striker_color: null, first_strike_value: null }),
  ];

  it('ends on the printed score: a deductive bout with a card on points', () => {
    // 3 against 1 is worth 2, then 2, then a point taken from her: 3, and nothing for the other.
    const row = fought('m-pool', [3, 0], { match_rules: rules({}, 'deductive') });
    expect(endOf(lineOf(row, deductive, [card(LONGSWORD.id, -1)]))).toEqual([3, 0]);
  });

  it('ends on the printed score: a bout that counts down', () => {
    // From five points each: she struck for 5, and was struck for 2.
    const row = fought('m-pool', [3, 0], {
      match_rules: rules({ scoringDirection: 'reverse_zero_loses' }),
    });
    const hits = [
      hit(1, { first_strike_value: 5 }),
      hit(2, { first_striker_color: 'blue', first_strike_value: 2 }),
    ];
    expect(endOf(lineOf(row, hits))).toEqual([3, 0]);
  });

  it('a bout fought in blue is turned round: she is red', () => {
    const row = asBlue(fought('m-pool', [4, 2]));
    const hits = [
      hit(1, {
        type: 'afterblow',
        first_striker_color: 'blue',
        first_strike_value: 3,
        afterblow_value: 1,
      }),
      hit(2, { first_striker_color: 'red', first_strike_value: 2 }),
    ];
    const line = lineOf(row, hits, [card(LONGSWORD.id, 1), card('0pp0-entry', -1)]);
    expect(line?.exchanges).toMatchObject([
      { scoringSide: 'red', scoreDelta: 3, defenderDelta: 1 },
      { scoringSide: 'blue', scoreDelta: 2, defenderDelta: null },
    ]);
    expect(line?.penalties.map(({ side, scoreDelta }) => [side, scoreDelta])).toEqual([
      ['red', 1],
      ['blue', -1],
    ]);
    expect(endOf(line)).toEqual([4, 2]);
  });

  it('says a double, with nobody ahead on it, and what the page draws with', () => {
    const row = fought('m-pool', [5, 0], { end_reason: 'first_to_points' });
    expect(lineOf(row, deductive)).toMatchObject({
      phaseType: 'pool',
      endReason: 'first_to_points',
      matchFormat: { pointCap: 5 },
      exchanges: [
        { sequence: 1, occurredAt: '2026-12-26T09:01:00Z', clockTimeMs: 4_000 },
        { sequence: 2 },
        { type: 'double', scoringSide: null, scoreDelta: null, defenderDelta: null },
      ],
    });
  });

  it('is left out of a bout of duels, whose card shows the duels won', () => {
    const phase = { count: 3, fightAll: false };
    const row = fought('m-pool', [3, 5], {
      winner_registration_id: LONGSWORD.id,
      red_round_wins: 2,
      blue_round_wins: 1,
      match_rules: rules({ teamDuels: { pool: phase, bracket: phase, finals: phase } }),
    });
    const best = bestWinOf(winsOf(herBoutsOf(ENTRIES, [row])));
    expect(best?.card).toMatchObject({ hers: 2, other: 1 });
    expect(lineOf(row, [hit(1)])).toBeNull();
  });

  it('is left out of a bout of several rounds', () => {
    const bestOf = { pool: 3, bracket: 3, finals: 3 };
    expect(
      lineOf(fought('m-pool', [5, 1], { match_rules: rules({ bestOf }) }), [hit(1)]),
    ).toBeNull();
  });
});

describe('the best number', () => {
  const numberOf = (rows: HerBoutRow[], hits: HitRow[] = []) => {
    const bouts = herBoutsOf(ENTRIES, rows);
    return bestNumberOf(bouts, sheetsOf(bouts, hits));
  };
  const hour = (n: number) => ({ started_at: `2026-12-26T1${n}:00:00Z` });

  // Given out of order, across two Tournaments: the clock puts them in order.
  const [first, second, last] = [
    fought('m-c', [5, 1], hour(1)),
    fought('m-b', [5, 1], {
      red_registration_id: SABRE.id,
      winner_registration_id: SABRE.id,
      ...hour(2),
    }),
    fought('m-a', [5, 1], hour(5)),
  ];
  const forfeit = fought('m-d', [0, 5], { ...hour(3), end_reason: 'forfeit' });

  it('three wins in a row, a bout given up stepped over', () => {
    expect(numberOf([last, forfeit, first, second])).toEqual({
      kind: 'winsInARow',
      wins: 3,
      bouts: 4,
    });
  });

  it.each([
    ['a draw', fought('m-e', [2, 2], hour(4))],
    ['a defeat', fought('m-e', [2, 5], hour(4))],
  ])('%s breaks it: the points are said', (_, between) => {
    const points = [hit(1, { match_id: 'm-a' })];
    expect(numberOf([last, between, first, second], points)).toMatchObject({ kind: 'points' });
  });

  const pool = fought('m-pool', [2, 5]);
  const afterblow = hit(1, { type: 'afterblow', first_strike_value: 3, afterblow_value: 1 });
  const VENUES = { scoringUnit: 'venues' };

  it.each([
    ['deductive, 3 against 1', rules({}, 'deductive'), afterblow, 2],
    ['full, 3 against 1', rules({}, 'full'), afterblow, 3],
    ['venues, a button of 3', rules(VENUES), hit(1, { first_strike_value: 3 }), 1],
    [
      'full, the afterblow she gave',
      rules({}, 'full'),
      { ...afterblow, first_striker_color: 'blue' as const },
      1,
    ],
  ])('the points she scored: %s', (_, match_rules, row, points) => {
    expect(numberOf([{ ...pool, match_rules }], [row])).toMatchObject({ points, bouts: 1 });
  });

  it('no point scored, no card', () => {
    expect(numberOf([pool], [hit(1, { first_striker_color: 'blue' })])).toBeUndefined();
  });

  const timed = (...times: number[]) => times.map((time, n) => hit(n + 1, { clock_time_ms: time }));
  it.each([
    ['the least one', timed(9_000, 4_000), 4_000],
    ['a clock that stood still says nothing', timed(1_000, 1_000), null],
    ['ten seconds are the most', timed(10_000, 20_000), 10_000],
    ['later than ten seconds', timed(10_001, 20_000), null],
    [
      'not the other’s',
      [hit(1, { first_striker_color: 'blue' }), ...timed(0, 9_000).slice(1)],
      9_000,
    ],
  ])('the fastest hit: %s', (_, hits, fastestMs) => {
    expect(numberOf([pool], hits)).toMatchObject({ kind: 'points', fastestMs });
  });

  it('a hit that gained her nothing is not the fastest', () => {
    const even = { type: 'afterblow' as const, first_strike_value: 1, afterblow_value: 1 };
    const row = { ...pool, match_rules: rules({}, 'deductive') };
    const hits = [hit(1, { ...even, clock_time_ms: 2_000 }), hit(2, { clock_time_ms: 7_000 })];
    expect(numberOf([row], hits)).toMatchObject({ points: 1, fastestMs: 7_000 });
  });

  it('the clock is asked bout by bout: two that stood still at two times say nothing', () => {
    const hits = [
      hit(1, { clock_time_ms: 1_000 }),
      hit(1, { match_id: 'm-e', clock_time_ms: 2_000 }),
    ];
    expect(numberOf([pool, fought('m-e', [2, 5])], hits)).toMatchObject({ fastestMs: null });
  });

  it('with the Exchanges not read, only a run is said', () => {
    const bouts = (rows: HerBoutRow[]) => herBoutsOf(ENTRIES, rows);
    expect(bestNumberOf(bouts([first, second, last]), undefined)?.kind).toBe('winsInARow');
    expect(bestNumberOf(bouts([pool]), undefined)).toBeUndefined();
  });
});
