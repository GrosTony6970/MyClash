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

/** Survivor (rulings 1231, 1286): "each team on its own", 5 points. */
const OWN: TeamSwapRule = { count: 'points', every: 5, who: 'own' };

describe("swapRuleRefusal of survivor: survivor's own check, asked first", () => {
  it('refuses best-of above 1 in any phase, read from a partial best-of', () => {
    expect(swapRuleRefusal({ teamSwap: OWN, bestOf: { finals: 3 } })).toEqual({
      code: 'survivor_with_best_of',
    });
  });

  it("refuses venues with survivor's own code, never ruling 1288's", () => {
    expect(swapRuleRefusal({ teamSwap: OWN, scoringUnit: 'venues' })).toEqual({
      code: 'survivor_with_venues',
    });
  });

  it('refuses a score that counts down from the cap', () => {
    expect(swapRuleRefusal({ teamSwap: OWN, scoringDirection: 'reverse_zero_loses' })).toEqual({
      code: 'survivor_counting_down',
    });
  });

  it('takes survivor in points, one round, counting up, and leaves ruling 1288 to the others', () => {
    const legal = { pool: 1, bracket: 1, finals: 1 };
    expect(
      swapRuleRefusal({ teamSwap: OWN, bestOf: legal, scoringDirection: 'normal' }),
    ).toBeNull();
    expect(swapRuleRefusal({ teamSwap: POINTS, bestOf: { finals: 3 } })).toBeNull();
    expect(ruleInForce({ teamSwap: OWN, scoringDirection: 'reverse_zero_loses' })).toBeNull();
    expect(ruleInForce({ teamSwap: OWN })).toEqual(OWN);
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
