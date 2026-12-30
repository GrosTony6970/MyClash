import { describe, expect, it } from 'vitest';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { nothingOnTheSheet } from './start-count';

/** What makes a sheet not empty: a live hit, card or score correction, of the round asked. */
const TABLES = ['exchanges', 'match_penalties', 'match_score_corrections'] as const;
const entry = { id: 'x', match_id: 'm1', round_number: 2, voided: false };

const asked = (table: string | null, over = {}, round?: number) => {
  const db = mockSupabase(
    Object.fromEntries(
      TABLES.map((name) => [name, { rows: name === table ? [{ ...entry, ...over }] : [] }]),
    ),
  );
  return { db, empty: nothingOnTheSheet(db.service as never, 'm1', round) };
};

describe('nothingOnTheSheet', () => {
  it('is empty with no entry at all, once every table was asked', async () => {
    const { db, empty } = asked(null);
    await expect(empty).resolves.toBe(true);
    for (const table of TABLES) expect(selectsFor(db.from, table)).toEqual(['id']);
  });

  it.each(TABLES)('is not empty with one live row of %s', async (table) => {
    await expect(asked(table).empty).resolves.toBe(false);
    await expect(asked(table, {}, 2).empty).resolves.toBe(false);
  });

  it.each(TABLES)('is empty with a voided row of %s, or one of another round', async (table) => {
    await expect(asked(table, { voided: true }).empty).resolves.toBe(true);
    await expect(asked(table, {}, 1).empty).resolves.toBe(true);
  });
});
