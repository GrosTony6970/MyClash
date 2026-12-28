/** The medal a bout is fought for, and how far it is in its bracket, for a person's recap of an Event (ruling 1915). */
import { describe, expect, it } from 'vitest';
import {
  type BoutPlace,
  boutDepth,
  bracketTokenOf,
  medalBoutOf,
  presentedStageOf,
} from './presentation';

const single = (size: number, round: number, position = 1): BoutPlace => ({
  phaseType: 'single_elim',
  round,
  position,
  config: { bracketSize: size },
});
const double = (over: object, round: number, position = 1): BoutPlace => ({
  phaseType: 'double_elim',
  round,
  position,
  config: { bracketSize: 8, wbRounds: 3, lbRounds: 4, secondChanceTarget: 'gold', ...over },
});

describe('the medal of a bout, and how far it is', () => {
  const BRONZE = { secondChanceTarget: 'bronze', lbRounds: 3, bronzeMatch: true };
  const NO_BRONZE_BOUT = { secondChanceTarget: 'bronze', lbRounds: 2, bronzeMatch: false };
  const outside = (phaseType: string) => ({ phaseType, round: null, position: null, config: {} });

  it.each<[string, BoutPlace, string | null, 'final' | 'third' | null, number]>([
    ['the final', single(16, 4), 'F', 'final', 1000],
    ['the bronze bout', single(16, 4, 2), 'F', 'third', 999],
    ['a semi-final', single(16, 3), 'SF', null, 99],
    ['a round of 16', single(16, 1), 'R16', null, 97],
    ['24 count as 32: a round of 32', single(24, 1), 'R32', null, 96],
    ['a round of a bracket of no known size', { ...single(8, 2), config: null }, 'B2', null, 52],
    ['a play-in', single(8, 0), 'PI', null, 0],
    ['gold: the grand final', double({}, 8), 'GF', 'final', 1000],
    ['gold: the reset', double({}, 9), 'GFR', 'final', 1000],
    ['gold: the last losers bout', double({}, 7), 'LB4', 'third', 999],
    ['gold: the winners final', double({}, 3), 'WBF', null, 99],
    ['gold: a play-in', double({}, 0), 'PI', null, 0],
    ['bronze: the winners final', double(BRONZE, 3), 'WBF', 'final', 1000],
    ['bronze: the bronze bout', double(BRONZE, 6), 'LB3', 'third', 999],
    [
      'bronze, no bronze bout: the last losers round',
      double(NO_BRONZE_BOUT, 5, 2),
      'LB2',
      null,
      99,
    ],
    ['a Pool bout', outside('pool'), null, null, -1],
    ['a bout made by hand', outside('single_elim'), null, null, -1],
  ])('%s', (_name, place, token, medal, depth) => {
    expect([bracketTokenOf(place), medalBoutOf(place), boutDepth(place)]).toEqual([
      token,
      medal,
      depth,
    ]);
  });

  const depthsOf = (config: object, rounds: number[]) =>
    rounds.map((round) => boutDepth(double(config, round)));

  it('is counted from the end: the semi-final of 8 is further than the quarter-final of 32', () => {
    expect(boutDepth(single(8, 2))).toBeGreaterThan(boutDepth(single(32, 3)));
    expect(boutDepth(single(8, 2))).toBe(boutDepth(single(32, 4)));
  });

  it('gold, 16: the losers’ round 2(r − 1) is as far as the winners’ round r whose losers come into it', () => {
    const gold = { bracketSize: 16, wbRounds: 4, lbRounds: 6 };
    expect(depthsOf(gold, [1, 2, 3, 4])).toEqual([96, 97, 98, 99]);
    expect(depthsOf(gold, [5, 6, 7, 8, 9])).toEqual([96.5, 97, 97.5, 98, 98.5]);
  });

  it('bronze, 16: the same rounds, one nearer to the end', () => {
    const bronze = { ...BRONZE, bracketSize: 16, wbRounds: 4, lbRounds: 5 };
    expect(depthsOf(bronze, [1, 2, 3])).toEqual([97, 98, 99]);
    expect(depthsOf(bronze, [5, 6, 7, 8])).toEqual([97.5, 98, 98.5, 99]);
  });

  it('a second chance from the last 8 of 32: its first round is after the winners’ quarter-final', () => {
    const cut = { bracketSize: 32, wbRounds: 5, lbRounds: 4, repechageEntryRound: 3 };
    expect(depthsOf(cut, [1, 2, 3, 4, 5])).toEqual([95, 96, 97, 98, 99]);
    expect(depthsOf(cut, [6, 7, 8, 9])).toEqual([97.5, 98, 98.5, 999]);
  });

  it('every semi-final and quarter-final that can be presented has one place, whatever the bracket', () => {
    const configs = [
      { bracketSize: 16, wbRounds: 4, lbRounds: 6 },
      { bracketSize: 32, wbRounds: 5, lbRounds: 4, repechageEntryRound: 3 },
      { ...BRONZE, bracketSize: 16, wbRounds: 4, lbRounds: 5 },
      { ...NO_BRONZE_BOUT, bracketSize: 16, wbRounds: 4, lbRounds: 4 },
    ];
    const rounds = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const places = [
      ...[4, 8, 16, 24, 32, 128].flatMap((size) =>
        rounds.slice(0, Math.ceil(Math.log2(size)) + 1).map((round) => single(size, round)),
      ),
      ...configs.flatMap((config) => rounds.map((round) => double(config, round))),
    ];
    const depthsAt = (stage: string) =>
      new Set(places.filter((place) => presentedStageOf(place) === stage).map(boutDepth));
    expect(depthsAt('semis')).toEqual(new Set([99]));
    expect(depthsAt('quarters')).toEqual(new Set([98]));
  });
});
