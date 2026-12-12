/**
 * The fill's request (ruling 1393): the mode only, "overall" or "by-pool-place". The N is gone,
 * and the strict schema refuses a request that still names it.
 */
import { describe, expect, it } from 'vitest';
import { PopulateBracketDto } from './populate-bracket.dto';

const parses = (body: unknown) => PopulateBracketDto.schema.safeParse(body).success;

describe('PopulateBracketDto', () => {
  it('takes the two modes, and no mode', () => {
    expect(parses({ seedingMode: 'by-pool-place' })).toBe(true);
    expect(parses({ seedingMode: 'overall' })).toBe(true);
    expect(parses({})).toBe(true);
  });

  it('refuses the old mode name (base: accepted)', () => {
    expect(parses({ seedingMode: 'top-n-per-pool' })).toBe(false);
  });

  it('refuses an N, with or without a mode (base: accepted)', () => {
    expect(parses({ topNPerPool: 3 })).toBe(false);
    expect(parses({ seedingMode: 'by-pool-place', topNPerPool: 3 })).toBe(false);
  });
});
