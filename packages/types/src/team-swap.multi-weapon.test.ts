import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_FORMAT_CONFIG } from './scoring-config';
import {
  ruleInForce,
  swapCountdown,
  swapDue,
  swapRuleRefusal,
  type SwapCorner,
  type SwapCounters,
  type SwapFormat,
} from './team-swap';

/**
 * Lyon AMHE's multi-weapon relay on today's settings (rulings 1402, 1403; armoury plan, Task 1.1):
 * both teams change Fighter every 30 seconds, and the bout lasts 3 minutes at most. Nothing here is
 * new code: the test proves the existing swap rule plays the club's turns.
 */
const LYON = {
  pointCap: 20,
  scoringDirection: 'reverse_zero_loses',
  timeLimitsSeconds: { pool: 180, bracket: 180, finals: 180 },
  teamSwap: { who: 'together', count: 'seconds', every: 30 },
} as const;

const FORMAT: SwapFormat = { ...DEFAULT_MATCH_FORMAT_CONFIG, ...LYON };
const RED: SwapCorner = { color: 'red', teamId: 'lyon-a' };
const BLUE: SwapCorner = { color: 'blue', teamId: 'dijon-b' };

/** Round 1 of a 3:00 bout, at `elapsedMs`; no exchange counted, no survivor. */
function at(elapsedMs: number): SwapCounters {
  return {
    exchanges: 0,
    points: 0,
    elapsedMs,
    limitMs: 180_000,
    round: 1,
    levelSteps: 0,
    appliedStep: null,
    survivor: null,
  };
}

describe('the multi-weapon relay: both teams change every 30 seconds, 3 minutes at most', () => {
  it('takes the rule as it is set', () => {
    expect(swapRuleRefusal(FORMAT)).toBeNull();
    expect(ruleInForce(FORMAT)).toEqual(LYON.teamSwap);
  });

  it('calls the first change at 30 seconds, for both teams at once', () => {
    expect(swapDue(FORMAT, RED, at(29_999), {})).toBeNull();
    expect(swapDue(FORMAT, BLUE, at(29_999), {})).toBeNull();
    const red = swapDue(FORMAT, RED, at(30_000), {});
    const blue = swapDue(FORMAT, BLUE, at(30_000), {});
    expect(red).toMatchObject({ k: 1 });
    expect(blue).toMatchObject({ k: 1 });
    expect(red?.key).not.toBe(blue?.key);
  });

  it('calls a fifth change at 2:30 and no sixth before the limit', () => {
    expect(swapDue(FORMAT, RED, at(150_000), {})).toMatchObject({ k: 5 });
    expect(swapDue(FORMAT, RED, at(179_999), {})).toMatchObject({ k: 5 });
  });

  it('counts down to the next change, and to none past the last one', () => {
    expect(swapCountdown(FORMAT, RED, at(10_000), {})).toEqual({ kind: 'seconds', msLeft: 20_000 });
    expect(swapCountdown(FORMAT, RED, at(155_000), {})).toEqual({ kind: 'now' });
    const fifth = swapDue(FORMAT, RED, at(155_000), {});
    expect(fifth).toMatchObject({ k: 5 });
    // The sixth change would fall at 3:00, the limit: nothing is left to count down to.
    expect(swapCountdown(FORMAT, RED, at(155_000), { [fifth!.key]: 5 })).toBeNull();
  });
});
