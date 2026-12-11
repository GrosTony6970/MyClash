/**
 * How many entrants a bracket counts as still in (G1, ruling 1145; ruling 1373): every active
 * Registration, past PostgREST's cut of 1000, and a refused read is a fault: it never counts as
 * "no entrants".
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { filtersFor, mockSupabase } from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { countBracketEntrants } from './entrant-reads';

beforeEach(quietFailedCalls);

const clientOf = (supabase: ReturnType<typeof mockSupabase>) => supabase.service as never;

describe('countBracketEntrants, individual Tournament', () => {
  it('counts the 1001st active Registration too, and not a withdrawn one', async () => {
    const rows = Array.from({ length: 1002 }, (_, i) => ({
      id: `r-${String(i).padStart(4, '0')}`,
      tournament_id: 't-1',
      status: i === 0 ? 'withdrawn' : 'registered',
    }));
    const supabase = mockSupabase({ registrations: { rows, maxRows: 1000 } });

    expect(await countBracketEntrants(clientOf(supabase), 't-1', 'individual')).toBe(1001);
    expect(filtersFor(supabase.from, 'registrations', 'in')[0]).toEqual([
      'status',
      ['registered', 'checked_in'],
    ]);
  });

  it('a refused read is a fault, not zero entrants', async () => {
    const supabase = mockSupabase({
      registrations: { data: null, error: { message: 'boom', code: '57014' } as never },
    });

    const error = await countBracketEntrants(clientOf(supabase), 't-1', 'individual').catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe('a paged read of the entrants: query_canceled (57014)');
  });
});
