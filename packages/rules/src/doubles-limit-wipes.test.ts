import { expect, it } from 'vitest';
import { doublesLimitWipes } from './match-format';
import type { MatchFormatConfig } from './match-format';

/** The board is wiped at the limit, where the limit is in force and the organiser chose so. */
const format = (maxDoubleHits: number | null, maxDoubleHitOutcome: string) =>
  ({ maxDoubleHits, maxDoubleHitOutcome }) as MatchFormatConfig;
const POOL = { phaseType: 'pool' } as const;

it('wipes from the limit on, not before', () => {
  const zero = format(3, 'double_loss_zero_scores');
  expect([2, 3, 4].map((doubles) => doublesLimitWipes(POOL, zero, doubles))).toEqual([
    false,
    true,
    true,
  ]);
});

it('never wipes with no limit, in a bracket, or where the result stands', () => {
  expect(doublesLimitWipes(POOL, format(null, 'double_loss_zero_scores'), 9)).toBe(false);
  expect(
    doublesLimitWipes({ phaseType: 'single_elim' }, format(3, 'double_loss_zero_scores'), 9),
  ).toBe(false);
  expect(doublesLimitWipes(POOL, format(3, 'result_stands'), 9)).toBe(false);
});
