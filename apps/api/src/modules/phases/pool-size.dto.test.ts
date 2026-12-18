import { describe, expect, it } from 'vitest';
import { generatePoolsSchema } from './dto/phases.dto';
import { drawRoundSchema, prepareRoundSchema } from './pool-rounds/pool-rounds.dto';

/**
 * A Pool size is 3 to 12 at every door that takes one (ruling 68): Generate pools, and a pool
 * round's prepare and draw, the Lower Pools' size too. The Format tab says the same rule
 * (`POOL_SIZES`, `formatIssues`).
 */
const DRAW = { how: 'balanced', keepMetApart: true, keepClubsApart: false };
const takes = (schema: { safeParse: (v: unknown) => { success: boolean } }, body: object) =>
  schema.safeParse(body).success;

describe('a Pool size, 3 to 12', () => {
  it.each([
    ['Generate pools', generatePoolsSchema, {}],
    ['prepare a round', prepareRoundSchema, {}],
    ['draw a round', drawRoundSchema, DRAW],
  ] as const)('%s', (_, schema, base) => {
    expect(takes(schema, { ...base, targetSize: 3 })).toBe(true);
    expect(takes(schema, { ...base, targetSize: 12 })).toBe(true);
    expect(takes(schema, { ...base, targetSize: 2 })).toBe(false);
    expect(takes(schema, { ...base, targetSize: 13 })).toBe(false);
  });

  it('a round drawn balanced, by strength or at random, and no other way (rulings 1428, 1429)', () => {
    for (const how of ['balanced', 'by-strength', 'random']) {
      expect(takes(drawRoundSchema, { ...DRAW, how })).toBe(true);
    }
    expect(takes(drawRoundSchema, { ...DRAW, how: 'by-rating' })).toBe(false);
  });

  it('the Lower Pools of a round, too', () => {
    expect(takes(prepareRoundSchema, { lower: { targetSize: 12 } })).toBe(true);
    expect(takes(prepareRoundSchema, { lower: { targetSize: 13 } })).toBe(false);
    expect(takes(drawRoundSchema, { ...DRAW, lower: { targetSize: 2 } })).toBe(false);
  });
});
