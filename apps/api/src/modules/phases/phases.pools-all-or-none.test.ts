import { beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall, LOST, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { withStampedRules } from './match-rules.fixtures';
import { PhasesService } from './phases.service';

// A lost answer is asked for again after 1 and 3 seconds: no test sleeps.
vi.mock('../../common/pause', () => ({ pause: vi.fn(async () => undefined) }));

/**
 * Generate Pools writes all the Pools or none (ruling 1083). Marie presses it for 40 Fighters in 8
 * Pools, and the database is lost while Pool 4 is written. Before, each Pool, its seats and its bouts
 * were calls of their own: three Pools stood, 25 Fighters had no Pool, and her next press was refused,
 * "A pool phase already exists". Now the database gets one call, `generate_pools` (0348): when it
 * fails, no phase stands and she presses again. That the function itself writes all or nothing is
 * proved on a real database (`scripts/lib/generate-pools-probe.mjs`).
 */
const T = 't-longsword';

// This file makes a call fail on purpose: its Database log line is not news.
beforeEach(quietFailedCalls);

const fighters: SupabaseRow[] = Array.from({ length: 40 }, (_, i) => ({
  id: `reg-${i + 1}`,
  tournament_id: T,
  status: 'registered',
  seed: i + 1,
  bib_number: null,
  persons: { club_id: null, hema_ratings_id: null, global_persons: null },
}));

/** The database is lost at the 4th Pool, whether each Pool is a call of its own or all are one. */
function lostAtPoolFour() {
  const [tables, stamp] = withStampedRules({
    phases: { rows: [], returning: { id: 'phase-new' } },
    tournaments: { rows: [{ id: T, weapon: null, event_id: null, entrant_kind: 'individual' }] },
    registrations: { rows: fighters },
    pools: { rows: [], returning: (row) => ({ id: `pool-${String(row['sort_order'])}` }) },
    pool_members: { rows: [] },
    matches: { rows: [] },
    event_programme_blocks: { rows: [] },
  });
  const supabase = mockSupabase(tables, { ...stamp, generate_pools: () => LOST });
  failCall(supabase.from, { table: 'pools', verb: 'insert', nth: 4 });
  const placement = { placeMatches: vi.fn(() => Promise.resolve()) };
  return { supabase, service: new PhasesService(supabase as never, placement as never) };
}

describe('Generate Pools when the database is lost at Pool 4 (ruling 1083)', () => {
  it('writes no phase and no Pool of its own, so the next press is not refused', async () => {
    const { supabase, service } = lostAtPoolFour();

    const thrown = await service.generatePools(T, { poolCount: 8 }).then(
      () => null,
      (cause: unknown) => cause as Error,
    );

    expect(supabase.writes.map((write) => `${write.op} ${write.table}`)).toEqual([]);
    expect(thrown?.message).toBe(lostOf('the call of generate_pools'));
  });
});
