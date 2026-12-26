/**
 * A Fighter's career counts every hit of hers. A PostgREST with a row cap (ours has none, `READ_PAGE`)
 * cuts a read and says nothing: after some 150 bouts, the hits past the 1000th would not count.
 */
import { describe, expect, it } from 'vitest';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { FightersService } from './fighters.service';

describe("the hits of a Fighter's career", () => {
  it('1500 hits over 250 bouts, in a database that answers 1000 rows at most: all are read', async () => {
    const bouts = Array.from({ length: 250 }, (_, i) => `m-${String(i).padStart(3, '0')}`);
    const rows = bouts.flatMap((matchId) =>
      Array.from({ length: 6 }, (_, n) => ({
        id: `${matchId}-${n}`,
        match_id: matchId,
        type: 'clean',
        voided: false,
      })),
    );
    const supabase = mockSupabase({ exchanges: { rows, maxRows: 1000 } });
    const reader = { supabase, fetch: FightersService.prototype['fetchCareerExchanges'] };

    expect(await reader.fetch(bouts)).toHaveLength(1500);
    expect(new Set(selectsFor(supabase.from, 'exchanges'))).toEqual(
      new Set(['id, match_id, type, voided']),
    );
  });
});
