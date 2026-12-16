import { describe, expect, it } from 'vitest';
import { sizeBody, sizeOutsideRule, type RoundSize } from './round-actions';

/**
 * A pool round's Pool size (ruling 68): 3 to 12, as on the Format tab and at the API. A size typed
 * outside it is sent as typed, so the page says the rule in her words before the write, instead of
 * dropping it for the default Pools of eight.
 */
const typed = (targetSize: string, lower = ''): RoundSize => ({
  poolCount: '',
  targetSize,
  lower: { poolCount: '', targetSize: lower },
});

describe('a pool round’s Pool size', () => {
  it('sends the size typed, whole numbers only', () => {
    expect(sizeBody(typed('2'))).toEqual({ targetSize: 2 });
    // Before, a 1 was dropped without a word and the round got Pools of eight.
    expect(sizeBody(typed('1'))).toEqual({ targetSize: 1 });
    expect(sizeBody(typed('6.5'))).toEqual({});
    expect(sizeBody(typed(''))).toEqual({});
  });

  it('3 to 12 is the rule, for the Upper (or only) Pools and the Lower ones', () => {
    expect(sizeOutsideRule(sizeBody(typed('3')))).toBe(false);
    expect(sizeOutsideRule(sizeBody(typed('12')))).toBe(false);
    expect(sizeOutsideRule(sizeBody(typed('2')))).toBe(true);
    expect(sizeOutsideRule(sizeBody(typed('13')))).toBe(true);
    expect(sizeOutsideRule(sizeBody(typed('6', '20'), true))).toBe(true);
    expect(sizeOutsideRule(sizeBody(typed('', '4'), true))).toBe(false);
  });
});
