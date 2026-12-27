import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, scopedTo, writesTo } from '../../common/testing/supabase-chain';
import { amountOf, assertTiersApart, replacePlanRows } from './plan-rows';

/**
 * An organiser presses "Add row" on the tiers and saves. The new row started at 0 points, as the first
 * one did: the server deleted every tier, then the insert was refused. The plan had no tier left, and
 * every referee was owed 0.
 */
const PLAN = 'plan-1';
const TABLE = 'referee_compensation_tiers';
const tier = (minTokens: number, amount: number, maxTokens: number | null = null) => ({
  minTokens,
  maxTokens,
  amount,
});

describe('replacePlanRows', () => {
  const rows = [
    { min_tokens: 0, max_tokens: 9, amount: 0 },
    { min_tokens: 10, max_tokens: null, amount: 10 },
  ];

  it('writes the new rows first, then deletes the others of this plan alone', async () => {
    const db = mockSupabase({ [TABLE]: { data: [{ id: 'a' }, { id: 'b' }], error: null } });

    await replacePlanRows(db.service as never, TABLE, PLAN, rows);

    const [write, gone] = writesTo(db, TABLE);
    expect(write).toMatchObject({
      op: 'upsert',
      row: rows.map((row) => ({ plan_id: PLAN, ...row })),
    });
    const upsert = db.from.mock.results[0]!.value.upsert;
    expect(upsert.mock.calls[0][1]).toEqual({ onConflict: 'plan_id,min_tokens' });
    expect(gone).toMatchObject({ op: 'delete' });
    expect(scopedTo(gone, 'plan_id')).toBe(PLAN);
    expect(filtersFor(db.from, TABLE, 'not')).toEqual([['id', 'in', '(a,b)']]);
  });

  it('deletes nothing when the write is refused', async () => {
    const db = mockSupabase({ [TABLE]: { data: null, error: { code: '23514', message: 'no' } } });

    await expect(replacePlanRows(db.service as never, TABLE, PLAN, rows)).rejects.toThrow();

    expect(writesTo(db, TABLE).map((write) => write.op)).toEqual(['upsert']);
  });

  it('empties a plan saved with no row', async () => {
    const db = mockSupabase({ [TABLE]: { data: [], error: null } });
    await replacePlanRows(db.service as never, TABLE, PLAN, []);
    expect(writesTo(db, TABLE).map((write) => write.op)).toEqual(['delete']);
  });
});

describe('assertTiersApart', () => {
  it('refuses two tiers from one number of points, by a code', () => {
    const twice = () => assertTiersApart([tier(0, 0), tier(10, 10), tier(0, 5)]);
    expect(twice).toThrow('Two tiers start at 0 points.');
    // The column keeps two decimals: these are one minimum there.
    expect(() => assertTiersApart([tier(9.501, 1), tier(9.5, 2)])).toThrow();
    expect(() => assertTiersApart([tier(0, 0), tier(0.5, 5)])).not.toThrow();
  });
});

describe('amountOf', () => {
  /** 0 to 9: 0, 10 to 19: 10, 20 to 30: 20. */
  const TIERS = [tier(10, 10, 19), tier(0, 0, 9), tier(20, 20, 30)];

  it.each([
    [0, 0],
    [9, 0],
    [10, 10],
    [19, 10],
    // Between two tiers: the rates allow half points, and 19.5 was owed 0.
    [19.5, 10],
    [20, 20],
    // Above the last maximum: more work was owed 0.
    [31, 20],
  ])('%s points earn %s', (points, amount) => {
    expect(amountOf(points, TIERS)).toBe(amount);
  });

  it('is 0 under every minimum, and with no tier', () => {
    expect(amountOf(4, [tier(5, 10)])).toBe(0);
    expect(amountOf(4, [])).toBe(0);
  });
});
