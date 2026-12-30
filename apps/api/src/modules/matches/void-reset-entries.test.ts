import { BadRequestException } from '@nestjs/common';
import { DATABASE_REFUSED_CODE } from '@myclash/types/database-refused';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOST, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  queriedTables,
  scopedTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { voidResetEntries } from './void-reset-entries';

/**
 * What a reset voids beside the hits: the cards, the score corrections, the protests, then the line-ups. A bout fought again
 * starts with nobody on the piste, and the partial key frees turn 1 (0296).
 */
const TABLES = [
  'match_penalties',
  'match_score_corrections',
  'match_protests',
  'match_lineups',
] as const;
type Table = (typeof TABLES)[number];

function resetting(over: Partial<Record<Table | 'match_orders', TableSeed>> = {}) {
  const db = mockSupabase({
    ...Object.fromEntries(TABLES.map((table) => [table, { rows: [] }])),
    ...over,
  });
  return { db, run: () => voidResetEntries(db.service as never, 'match-1', 'replay the bout') };
}
const written = (db: ReturnType<typeof resetting>['db']) => db.writes.map(({ table }) => table);

afterEach(() => vi.restoreAllMocks());

describe('voidResetEntries', () => {
  it('voids the live rows of the bout, table after table, in this order', async () => {
    const { db, run } = resetting();
    await run();

    expect(written(db)).toEqual(TABLES);
    for (const write of db.writes) {
      const reason = { voided_reason: 'replay the bout' };
      expect(write.op).toBe('update');
      expect(write.row).toEqual({
        voided: true,
        // The table of the score corrections has no reason: the public reads it (0376).
        ...(write.table !== 'match_score_corrections' && reason),
      });
      expect(scopedTo(write, 'match_id')).toBe('match-1');
      expect(scopedTo(write, 'voided')).toBe(false);
    }
  });

  // Ruling 1306: the declared orders stay. A bout reset after the reveal starts again from place 1.
  it('keeps the declared orders of the bout', async () => {
    const { db, run } = resetting({
      match_orders: { rows: [{ id: 'order-1', match_id: 'match-1', voided: false }] },
    });
    await run();

    expect(queriedTables(db.from)).toEqual(TABLES);
    expect(written(db)).not.toContain('match_orders');
  });

  describe.each(TABLES)('a void of %s that failed stops the reset there', (table) => {
    const upTo = TABLES.slice(0, TABLES.indexOf(table) + 1);

    it('a fault is a 500 in our words', async () => {
      quietFailedCalls();
      const { db, run } = resetting({ [table]: LOST });
      await expect(run()).rejects.toThrow(lostOf(`the write of ${table}`));
      expect(written(db)).toEqual(upTo);
    });

    it('a refusal is a 400', async () => {
      quietFailedCalls();
      const { db, run } = resetting({
        [table]: { data: null, error: { code: '23514', message: 'Marker' } },
      });
      const failure = await run().catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(BadRequestException);
      expect((failure as BadRequestException).getResponse()).toMatchObject({
        code: DATABASE_REFUSED_CODE,
      });
      expect(written(db)).toEqual(upTo);
    });
  });
});
