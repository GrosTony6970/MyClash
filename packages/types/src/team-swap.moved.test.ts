import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_FORMAT_CONFIG } from './scoring-config';
import {
  swapClockOf,
  swapPoints,
  usedUpNumbers,
  type SurvivorCue,
  type SwapClockArgs,
  type SwapFormat,
} from './team-swap';

/**
 * The counters the pad and the TV both read (slice 4, call 26): moved from the pad
 * (`apps/web-staff/src/lib/swap-cue.ts`), whose own tests still run against them there. A bracket
 * bout of 3:00 that is level at time takes a minute of extra time, then sudden death.
 */
const BRACKET_3_00 = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  pointCap: 15,
  timeLimitsSeconds: { pool: 180, bracket: 180, finals: 180 },
};

describe('swapPoints: the points a points rule counts (call 10; ruling 1284)', () => {
  it('a board that counts up: the higher score', () => {
    expect(swapPoints({ redScore: 7, blueScore: 4 }, BRACKET_3_00)).toBe(7);
    expect(swapPoints({ redScore: 3, blueScore: 9 }, BRACKET_3_00)).toBe(9);
  });

  it('a board that counts down from the cap: the higher of the points each side earned', () => {
    const down = { ...BRACKET_3_00, scoringDirection: 'reverse_zero_loses' as const };
    expect(swapPoints({ redScore: 10, blueScore: 12 }, down)).toBe(5);
    expect(swapPoints({ redScore: 15, blueScore: 15 }, down)).toBe(0);
  });
});

describe('swapClockOf: where the clock stands, all but the time (call 11)', () => {
  const clockAt = (more: Partial<SwapClockArgs> = {}) =>
    swapClockOf({
      matchFormat: BRACKET_3_00,
      phaseType: 'single_elim',
      matchNumberLabel: 'R16-1',
      round: 1,
      levelSteps: 0,
      ...more,
    });

  it('regulation: the 3:00 limit, no step applied', () => {
    expect(clockAt()).toEqual({ limitMs: 180_000, round: 1, levelSteps: 0, appliedStep: null });
  });

  it('one step taken: the minute of extra time is the step applied (levelSteps − 1)', () => {
    expect(clockAt({ levelSteps: 1, round: 2 })).toEqual({
      limitMs: 180_000,
      round: 2,
      levelSteps: 1,
      appliedStep: { kind: 'extra_time', seconds: 60 },
    });
  });

  it('two steps taken: sudden death is the step applied', () => {
    expect(clockAt({ levelSteps: 2 }).appliedStep).toEqual({ kind: 'sudden_death' });
  });

  it('a phase with no time limit: no limit', () => {
    const none = { pool: null, swiss: null, bracket: null, finals: null };
    const unlimited = { ...BRACKET_3_00, timeLimitsSeconds: none };
    expect(clockAt({ matchFormat: unlimited }).limitMs).toBeNull();
  });

  it('a pool bout reads the pool chain: a draw, no extra time', () => {
    const pool = clockAt({ phaseType: 'pool', matchNumberLabel: null, levelSteps: 1 });
    expect(pool.appliedStep).toEqual({ kind: 'draw' });
  });
});

describe('usedUpNumbers: the Slot numbers survivor used up (call 22)', () => {
  const OWN_5: SwapFormat = { teamSwap: { count: 'points', every: 5, who: 'own' } };
  const side = (byNumber: Record<number, number>): SurvivorCue => ({
    taken: { size: 3, byNumber, unnumbered: 0 },
    onPiste: 1,
    named: true,
  });

  it('a number that took N or more is used up, on each side', () => {
    const survivor = { red: side({ 1: 5, 2: 4 }), blue: side({ 2: 3, 3: 7 }) };
    expect(usedUpNumbers(OWN_5, survivor)).toEqual({ red: [1], blue: [3] });
  });

  it('none used up: null', () => {
    expect(usedUpNumbers(OWN_5, { red: side({ 1: 4 }), blue: side({}) })).toBeNull();
  });

  it('a bout not fought under survivor, or with no rule in force: null', () => {
    expect(usedUpNumbers(OWN_5, null)).toBeNull();
    const survivor = { red: side({ 1: 5 }), blue: side({}) };
    expect(usedUpNumbers({ teamSwap: undefined }, survivor)).toBeNull();
  });
});
