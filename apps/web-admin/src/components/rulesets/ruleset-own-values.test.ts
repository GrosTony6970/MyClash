import { describe, expect, it } from 'vitest';
import {
  acceptsLeaf,
  acceptsWinBonus,
  dialDiffers,
  differsFromEngine,
  ownTeamSwap,
  shownDial,
  shownLeaf,
  storedOwn,
  swapScoringOf,
  withDial,
  withOwn,
  withoutOwn,
} from './ruleset-own-values';

/**
 * A ruleset's own values against the engine's (operator rulings 59, 60, 134, 137): what a field
 * shows, when it is "modified", and what an edit or a Reset leaves stored.
 */
describe('a match format field', () => {
  it('shows the engine’s value when the ruleset stores none', () => {
    expect(shownLeaf({}, 'pointCap')).toBe(10);
    expect(shownLeaf({}, 'pool')).toBe(90);
    expect(differsFromEngine({}, 'pointCap')).toBe(false);
  });

  it('shows a stored "no limit" as none, and badges it', () => {
    const own = { timeLimitsSeconds: { pool: null } };
    expect(shownLeaf(own, 'pool')).toBeNull();
    expect(differsFromEngine(own, 'pool')).toBe(true);
  });

  it('shows the engine’s value for a stored leaf the engine refuses, without a badge', () => {
    const own = { pointCap: null, softClockLimitSeconds: -1 };
    expect(shownLeaf(own, 'pointCap')).toBe(10);
    expect(shownLeaf(own, 'softClockLimitSeconds')).toBe(5);
    expect(differsFromEngine(own, 'pointCap')).toBe(false);
  });

  it('takes only what the engine takes', () => {
    expect(acceptsLeaf('pointCap', 0)).toBe(false);
    expect(acceptsLeaf('pointCap', 7)).toBe(true);
    expect(acceptsLeaf('pool', null)).toBe(true);
    expect(acceptsLeaf('softClockLimitSeconds', 0)).toBe(true);
  });
});

describe('an edit and a Reset', () => {
  it('stores the one leaf edited beside what was stored', () => {
    expect(withOwn({ maxDoubleHitOutcome: 'draw_zero_scores' }, 'bracket', 120)).toEqual({
      maxDoubleHitOutcome: 'draw_zero_scores',
      timeLimitsSeconds: { bracket: 120 },
    });
  });

  it('empties a leaf typed back to the engine’s value', () => {
    expect(withOwn({ pointCap: 7 }, 'pointCap', 10)).toEqual({});
  });

  it('removes the time limits once the last one is reset', () => {
    const own = { pointCap: 7, timeLimitsSeconds: { pool: 120 } };
    expect(withoutOwn(own, 'pool')).toEqual({ pointCap: 7 });
    expect(withoutOwn({ timeLimitsSeconds: { pool: 120, finals: 60 } }, 'pool')).toEqual({
      timeLimitsSeconds: { finals: 60 },
    });
  });

  it('keeps a Swiss time the box does not show when the pool is reset', () => {
    expect(withoutOwn({ timeLimitsSeconds: { pool: 120, swiss: 60 } }, 'pool')).toEqual({
      timeLimitsSeconds: { swiss: 60 },
    });
  });

  it('empties a time limit typed back to the engine’s value', () => {
    expect(withOwn({ timeLimitsSeconds: { pool: 120 } }, 'pool', 90)).toEqual({});
  });

  it('stores nothing when the ruleset sets nothing of its own', () => {
    expect(storedOwn({})).toBeNull();
    expect(storedOwn({ pointCap: 7 })).toEqual({ pointCap: 7 });
  });
});

describe('a won-venues field', () => {
  const LEAVES = [
    ['venuesPerRoundPool', 'pool'],
    ['venuesPerRoundBracket', 'bracket'],
    ['venuesPerRoundFinals', 'finals'],
  ] as const;

  it.each(LEAVES)('%s shows the engine default when the ruleset stores none', (leaf) => {
    expect(shownLeaf({}, leaf)).toBe(5);
    expect(differsFromEngine({}, leaf)).toBe(false);
  });

  it.each(LEAVES)('%s is an own value when set, badged', (leaf, phase) => {
    const own = { venuesPerRound: { [phase]: 7 } };
    expect(shownLeaf(own, leaf)).toBe(7);
    expect(differsFromEngine(own, leaf)).toBe(true);
  });

  it.each(LEAVES)('%s shows the engine default for a value the engine refuses', (leaf, phase) => {
    expect(shownLeaf({ venuesPerRound: { [phase]: 51 } }, leaf)).toBe(5);
  });

  it('stores the one phase edited beside the others, and empties on the default', () => {
    expect(withOwn({ venuesPerRound: { pool: 7 } }, 'venuesPerRoundBracket', 9)).toEqual({
      venuesPerRound: { pool: 7, bracket: 9 },
    });
    expect(withOwn({ pointCap: 7, venuesPerRound: { pool: 7 } }, 'venuesPerRoundPool', 5)).toEqual({
      pointCap: 7,
    });
  });

  it('shows the scoring unit and the stop flag as plain leaves', () => {
    expect(shownLeaf({}, 'scoringUnit')).toBe('points');
    expect(shownLeaf({ scoringUnit: 'venues' }, 'scoringUnit')).toBe('venues');
    expect(shownLeaf({}, 'stopWhenDecided')).toBe(true);
    expect(differsFromEngine({ stopWhenDecided: false }, 'stopWhenDecided')).toBe(true);
  });
});

describe('a best-of field', () => {
  const LEAVES = [
    ['bestOfPool', 'pool'],
    ['bestOfBracket', 'bracket'],
    ['bestOfFinals', 'finals'],
  ] as const;

  it.each(LEAVES)('%s shows a single round when the ruleset stores none', (leaf) => {
    expect(shownLeaf({}, leaf)).toBe(1);
    expect(differsFromEngine({}, leaf)).toBe(false);
  });

  it.each(LEAVES)('%s shows its stored best-of, badged', (leaf, phase) => {
    const own = { bestOf: { [phase]: 3 } };
    expect(shownLeaf(own, leaf)).toBe(3);
    expect(differsFromEngine(own, leaf)).toBe(true);
  });

  it.each(LEAVES)(
    '%s shows a single round for an even stored best-of, without a badge',
    (leaf, phase) => {
      const own = { bestOf: { [phase]: 4 } };
      expect(shownLeaf(own, leaf)).toBe(1);
      expect(differsFromEngine(own, leaf)).toBe(false);
    },
  );

  it('stores the one phase edited beside the others', () => {
    expect(withOwn({ bestOf: { pool: 3 } }, 'bestOfBracket', 5)).toEqual({
      bestOf: { pool: 3, bracket: 5 },
    });
  });

  it.each(LEAVES)(
    '%s empties on a single round or a Reset, and its object with it',
    (leaf, phase) => {
      const own = { pointCap: 7, bestOf: { [phase]: 3 } };
      expect(withOwn(own, leaf, 1)).toEqual({ pointCap: 7 });
      expect(withoutOwn(own, leaf)).toEqual({ pointCap: 7 });
    },
  );

  it('keeps a Swiss best-of the box does not show when the pool is reset', () => {
    expect(withoutOwn({ bestOf: { pool: 3, swiss: 5 } }, 'bestOfPool')).toEqual({
      bestOf: { swiss: 5 },
    });
  });

  it('leaves the time limits alone, and they leave it alone', () => {
    const own = { timeLimitsSeconds: { pool: 120 }, bestOf: { pool: 3 } };
    expect(shownLeaf(own, 'pool')).toBe(120);
    expect(shownLeaf(own, 'bestOfPool')).toBe(3);
    expect(withoutOwn(own, 'pool')).toEqual({ bestOf: { pool: 3 } });
    expect(withoutOwn(own, 'bestOfPool')).toEqual({ timeLimitsSeconds: { pool: 120 } });
    expect(withOwn(own, 'bestOfPool', 7)).toEqual({
      timeLimitsSeconds: { pool: 120 },
      bestOf: { pool: 7 },
    });
  });
});

describe('the swap rule (slice 3a, call 3; S4)', () => {
  it('reads a stored survivor rule back whole', () => {
    const own = { count: 'points', every: 5, who: 'own' };
    expect(ownTeamSwap({ teamSwap: own })).toEqual(own);
    expect(ownTeamSwap({ teamSwap: { ...own, who: 'survivor' } })).toBeNull();
  });

  it('is played with the best-of, unit and direction the box shows', () => {
    const own = {
      scoringUnit: 'venues',
      bestOf: { finals: 3 },
      scoringDirection: 'reverse_zero_loses',
    };
    expect(swapScoringOf(own, true)).toEqual({
      scoringUnit: 'venues',
      bestOf: { pool: 1, bracket: 1, finals: 3 },
      scoringDirection: 'reverse_zero_loses',
    });
    // An engine with no venues (Points cap) scores in points, whatever a row stores.
    expect(swapScoringOf(own, false).scoringUnit).toBe('points');
  });

  it('reads a stored Swiss best-of the box does not show (S4 review Minor 3)', () => {
    const own = { teamSwap: { count: 'points', every: 5, who: 'own' }, bestOf: { swiss: 3 } };
    expect(swapScoringOf(own, false).bestOf).toEqual({ swiss: 3, pool: 1, bracket: 1, finals: 1 });
  });
});

describe('a TF v1 dial', () => {
  it('follows the engine unless set, and empties when the engine value is set back', () => {
    expect(shownDial({}, 'winBonus')).toBe(3);
    expect(dialDiffers({ winBonus: 5 }, 'winBonus')).toBe(true);
    expect(withDial({ winBonus: 5 }, 'winBonus', 3)).toEqual({});
    expect(withDial({}, 'doublePenaltyFormula', '0')).toEqual({ doublePenaltyFormula: '0' });
  });

  it('takes a win bonus the engine takes', () => {
    expect(acceptsWinBonus(0)).toBe(true);
    expect(acceptsWinBonus(-1)).toBe(false);
    expect(acceptsWinBonus(1.5)).toBe(false);
  });
});
