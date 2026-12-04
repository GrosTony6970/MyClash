import { describe, expect, it } from 'vitest';
import { MatchFormatConfigSchema } from './match-format';
import { COUNTS_OF_WHO } from './team-swap-bounds';

const parse = (teamSwap: unknown) => MatchFormatConfigSchema.safeParse({ teamSwap });

describe('the swap rule in a match format', () => {
  it('takes every pair the design offers: together on all three counts, one team at a time on exchanges or seconds', () => {
    for (const rule of [
      { count: 'exchanges', every: 3, who: 'together' },
      { count: 'points', every: 5, who: 'together' },
      { count: 'seconds', every: 30, who: 'together' },
      { count: 'exchanges', every: 3, who: 'alternating' },
      { count: 'seconds', every: 30, who: 'alternating' },
      { count: 'points', every: 5, who: 'own' },
    ]) {
      expect(parse(rule).data?.teamSwap).toEqual(rule);
    }
  });

  it('refuses one team at a time on points', () => {
    expect(parse({ count: 'points', every: 5, who: 'alternating' }).success).toBe(false);
  });

  it('refuses survivor on anything but points, in its own words', () => {
    const answer = parse({ count: 'seconds', every: 30, who: 'own' });
    expect(answer.error?.issues.map((issue) => issue.message)).toEqual([
      'each team on its own counts points, not seconds',
    ]);
  });

  it('takes exactly the pairs of `COUNTS_OF_WHO`, the list the screens offer', () => {
    for (const who of ['together', 'alternating', 'own'] as const) {
      for (const count of ['exchanges', 'points', 'seconds'] as const) {
        const offered = (COUNTS_OF_WHO[who] as readonly string[]).includes(count);
        expect(parse({ count, every: 5, who }).success, `${who} × ${count}`).toBe(offered);
      }
    }
  });

  it('refuses an unknown inner key, a missing key and a value outside the enums', () => {
    for (const rule of [
      { count: 'seconds', every: 30, who: 'together', extra: 1 },
      { count: 'seconds', every: 30 },
      { count: 'seconds', every: 30, who: 'survivor' },
      { count: 'minutes', every: 1, who: 'together' },
    ]) {
      expect(parse(rule).success).toBe(false);
    }
  });

  it("refuses an every outside its count's bound, and takes each bound", () => {
    const refused: Array<[string, number]> = [
      ['seconds', 0],
      ['seconds', 4],
      ['seconds', 3601],
      ['seconds', 2.5],
      ['exchanges', 0],
      ['exchanges', 51],
      ['points', 0],
      ['points', 101],
    ];
    for (const [count, every] of refused) {
      expect(parse({ count, every, who: 'together' }).success).toBe(false);
    }
    const taken: Array<[string, number]> = [
      ['seconds', 5],
      ['seconds', 3600],
      ['exchanges', 1],
      ['exchanges', 50],
      ['points', 1],
      ['points', 100],
    ];
    for (const [count, every] of taken) {
      expect(parse({ count, every, who: 'together' }).success).toBe(true);
    }
  });

  it('keeps the inner object readable through the schema shape', () => {
    // The readers of `.shape` (the API's named-key check) walk into the rule: the pair check must
    // not hide the object behind a wrapper.
    const inner = MatchFormatConfigSchema.shape.teamSwap.unwrap().shape;
    expect(Object.keys(inner).sort()).toEqual(['count', 'every', 'who']);
  });
});
