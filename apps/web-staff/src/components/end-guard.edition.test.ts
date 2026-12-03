import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  EDITION_2026_10,
  type MatchFormatConfig,
} from '@myclash/types';
import { endIsEarly, endRefusedOnPad, levelBoardWinner, limitEnd, pressedOn } from './end-guard';

// Moved from `end-guard.test.ts` (Size rule, slice 3b S6), with the helpers it reads.
// A 90s pool bout to 10 points.
const format: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  pointCap: 10,
  timeLimitsSeconds: { pool: 90, bracket: 180, finals: 180 },
};
const score = (redScore: number, blueScore: number, doubles = 0) => ({
  redScore,
  blueScore,
  doubles,
  redVenuesWon: 0,
  blueVenuesWon: 0,
});
const POOL = { phaseType: 'pool' as const, matchNumberLabel: null };

/**
 * Each wrapper asks with the edition it is given, never one of its own: a bout
 * of a ruleset version from before 2026-10-11 is decided as it was then. The
 * pad holds only today's edition by name; the older one is written out.
 */
describe('the edition of the end decision', () => {
  const OLD = '2026-04' as const;
  const reverse: MatchFormatConfig = {
    ...format,
    pointCap: 5,
    scoringDirection: 'reverse_zero_loses',
    maxDoubleHits: 3,
    maxDoubleHitOutcome: 'double_loss_zero_scores',
  };
  // Both out of points on one afterblow: red 2 below zero, blue 1 below.
  const bothOut = { ...score(0, 0), redBelowZero: 2, blueBelowZero: 1 };
  const wiped = score(0, 0, 3);
  const BRACKET = { phaseType: 'single_elim' as const, matchNumberLabel: null };

  it('limitEnd and pressedOn: the doubles limit first since, the cap first before', () => {
    expect(limitEnd(wiped, POOL, reverse, OLD)).toBeNull();
    expect(limitEnd(wiped, POOL, reverse, EDITION_2026_10)).toBe('max_doubles');
    expect(pressedOn(wiped, reverse, POOL, OLD, false)).toEqual({ red: 0, blue: 0 });
    expect(pressedOn(wiped, reverse, POOL, EDITION_2026_10, false)).toEqual({
      red: 0,
      blue: 0,
      endReason: 'max_doubles',
    });
    expect(pressedOn(bothOut, reverse, POOL, OLD, false)).toEqual({ red: 0, blue: 0 });
    expect(pressedOn(bothOut, reverse, POOL, EDITION_2026_10, false)).toEqual({
      red: 0,
      blue: 0,
      winner: 'blue',
    });
  });

  it('endIsEarly and endRefusedOnPad ask the doubles limit with the edition too', () => {
    expect(endIsEarly(reverse, 'pool', null, 30_000, wiped, OLD, false)).toBe(true);
    expect(endIsEarly(reverse, 'pool', null, 30_000, wiped, EDITION_2026_10, false)).toBe(false);
    const refused = (edition: typeof OLD | typeof EDITION_2026_10) =>
      endRefusedOnPad({
        survivorEnd: false,
        matchFormat: reverse,
        ...POOL,
        elapsedMs: 30_000,
        score: wiped,
        levelStepsTaken: 0,
        edition,
      });
    expect(refused(OLD)).toEqual({ reason: 'time_not_finished' });
    expect(refused(EDITION_2026_10)).toBeNull();
  });

  it('levelBoardWinner and endIsEarly: both at zero is nobody before, blue since', () => {
    expect(levelBoardWinner(bothOut, reverse, OLD)).toBeNull();
    expect(levelBoardWinner(bothOut, reverse, EDITION_2026_10)).toBe('blue');
    expect(endIsEarly(reverse, 'pool', null, 30_000, bothOut, OLD, false)).toBe(true);
    expect(endIsEarly(reverse, 'pool', null, 30_000, bothOut, EDITION_2026_10, false)).toBe(false);
  });

  it('endRefusedOnPad: a level bracket board waits for its time before, ends since', () => {
    const refused = (edition: typeof OLD | typeof EDITION_2026_10) =>
      endRefusedOnPad({
        survivorEnd: false,
        matchFormat: reverse,
        ...BRACKET,
        elapsedMs: 30_000,
        score: bothOut,
        levelStepsTaken: 0,
        edition,
      });
    expect(refused(OLD)).toEqual({ reason: 'time_not_finished' });
    expect(refused(EDITION_2026_10)).toBeNull();
  });
});
