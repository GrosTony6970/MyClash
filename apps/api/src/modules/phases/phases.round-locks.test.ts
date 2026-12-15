/**
 * Round 1's Pools are locked once round 2 is drawn (S2 part 2, spec call 9; `round-locks.ts`):
 * Generate Pools, adding a Pool and deleting one are refused, and round 1 is deleted only while
 * no later round exists. Each refusal comes before any write.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { PhasesService } from './phases.service';

const T = 't-1';
const phase = (round: number, drawnAt: string | null) => ({
  id: `r${round}`,
  tournament_id: T,
  type: 'pool',
  round,
  drawn_at: drawnAt,
  config_json: {},
});

function world(round2DrawnAt: string | null) {
  const supabase = mockSupabase({
    phases: { rows: [phase(1, null), phase(2, round2DrawnAt)] },
    tournaments: { rows: [{ id: T, events: { organization_id: 'org-1' } }] },
    pools: {
      rows: [
        {
          id: 'pool-1',
          name: 'Pool 1',
          phase_id: 'r1',
          sort_order: 0,
          phases: {
            id: 'r1',
            tournament_id: T,
            tournaments: {
              event_id: 'e-1',
              weapon: null,
              entrant_kind: 'individual',
              events: { organization_id: 'org-1' },
            },
          },
        },
      ],
    },
    matches: { rows: [] },
  });
  const orgs = { assertOrgRole: vi.fn(() => Promise.resolve()) };
  const service = new PhasesService(supabase as never, {} as never, undefined, orgs as never);
  return { service, supabase };
}

const codeOf = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return ((error as ConflictException).getResponse() as { code: string }).code;
};

describe('round 1 once round 2 is drawn', () => {
  const DRAWN = '2026-12-19T13:00:00Z';

  it('Generate Pools is refused, and writes nothing', async () => {
    const { service, supabase } = world(DRAWN);
    expect(await codeOf(service.generatePools(T, { poolCount: 2 }, true, 'u-1'))).toBe(
      'later_round_drawn',
    );
    expect(supabase.writes).toEqual([]);
  });

  it('adding a Pool to round 1 is refused', async () => {
    expect(await codeOf(world(DRAWN).service.addEmptyPool(T, 'u-1', 1))).toBe('later_round_drawn');
  });

  it('deleting a Pool of round 1 is refused', async () => {
    const { service, supabase } = world(DRAWN);
    expect(await codeOf(service.deletePool('pool-1', 'u-1'))).toBe('later_round_drawn');
    expect(supabase.writes).toEqual([]);
  });

  it("round 1's Pools are not deleted while round 2 exists, even prepared", async () => {
    const { service, supabase } = world(null);
    expect(await codeOf(service.deleteAllPools(T, 'u-1', 1))).toBe('later_round_exists');
    expect(supabase.writes).toEqual([]);
  });
});
