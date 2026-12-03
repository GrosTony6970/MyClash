import { describe, expect, it } from 'vitest';
import { ruleInForce, swapRuleRefusal, type TeamSwapRule } from './team-swap';

const POINTS: TeamSwapRule = { count: 'points', every: 5, who: 'together' };
const EXCHANGES: TeamSwapRule = { count: 'exchanges', every: 3, who: 'alternating' };
const SECONDS: TeamSwapRule = { count: 'seconds', every: 30, who: 'together' };

describe('swapRuleRefusal', () => {
  it('refuses a points rule on a bout scored in venues (ruling 1288)', () => {
    expect(swapRuleRefusal({ teamSwap: POINTS, scoringUnit: 'venues' })).toEqual({
      code: 'swap_points_with_venues',
    });
  });

  it('takes an exchanges or seconds rule in venues, and a points rule in points', () => {
    expect(swapRuleRefusal({ teamSwap: EXCHANGES, scoringUnit: 'venues' })).toBeNull();
    expect(swapRuleRefusal({ teamSwap: SECONDS, scoringUnit: 'venues' })).toBeNull();
    expect(swapRuleRefusal({ teamSwap: POINTS, scoringUnit: 'points' })).toBeNull();
  });

  it('reads a stored format that holds no unit as points, and no rule as nothing to refuse', () => {
    expect(swapRuleRefusal({ teamSwap: POINTS })).toBeNull();
    expect(swapRuleRefusal({ scoringUnit: 'venues' })).toBeNull();
    expect(swapRuleRefusal({})).toBeNull();
  });
});

describe('ruleInForce', () => {
  it('answers null for a rule the refusal names', () => {
    expect(ruleInForce({ teamSwap: POINTS, scoringUnit: 'venues' })).toBeNull();
  });

  it('answers the rule of a legal format', () => {
    expect(ruleInForce({ teamSwap: POINTS, scoringUnit: 'points' })).toEqual(POINTS);
    expect(ruleInForce({ teamSwap: SECONDS, scoringUnit: 'venues' })).toEqual(SECONDS);
  });

  it('answers null for a format with no rule', () => {
    expect(ruleInForce({ scoringUnit: 'points' })).toBeNull();
  });
});
