/**
 * The only Upper Pool of a drawn round goes only with its round (`pool-rounds/last-upper-pool.ts`).
 * Round 2 has levels, "places only": Marie deletes its one Upper Pool, the Lower Pool is fought to
 * the end, and the bracket, which takes Upper Fighters only, never fills.
 */
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { PhasesService } from './phases.service';
import { drawInto } from './pool-rounds/draw-into';
import type { RoundPool } from './pool-rounds/plan-round-writes';

const T = 't-1';
const DRAWN = '2026-12-19T13:00:00Z';
type Tier = 'upper' | 'lower' | null;

interface World {
  /** Round 2's Pools, Pool 2 first. */
  tiers: Tier[];
  drawnAt?: string | null;
  fought?: string[];
  /** The status of the bouts of `fought`: completed unless said. */
  status?: string;
  round?: number;
}

/** Round 2's Pools, and Pool 1, an Upper one of another round: it never counts for round 2. */
const poolRows = (tiers: Tier[], phase: { id: string }) => [
  { id: 'pool-1', phase_id: 'r1', tier: 'upper' as Tier },
  ...tiers.map((tier, i) => ({
    id: `pool-${i + 2}`,
    name: `Pool ${i + 2}`,
    phase_id: phase.id,
    sort_order: i + 1,
    tier,
    phases: {
      ...phase,
      tournaments: {
        event_id: 'e-1',
        weapon: null,
        entrant_kind: 'individual',
        events: { organization_id: 'org-1' },
      },
    },
  })),
];

function world({ tiers, drawnAt = DRAWN, fought = [], status = 'completed', round = 2 }: World) {
  const phase = {
    id: 'r2',
    tournament_id: T,
    type: 'pool',
    round,
    drawn_at: drawnAt,
    config_json: {},
  };
  const supabase = mockSupabase(
    {
      phases: { rows: [{ ...phase, id: 'r1', round: 1, drawn_at: null }, phase] },
      tournaments: { rows: [{ id: T, events: { organization_id: 'org-1' } }] },
      pools: {
        rows: poolRows(tiers, phase),
      },
      pool_members: { rows: [] },
      matches: {
        rows: fought.map((poolId) => ({
          id: `bout-of-${poolId}`,
          pool_id: poolId,
          phase_id: 'r2',
          status,
        })),
      },
    },
    { renumber_prepared_rounds: () => ({ data: 0, error: null }) },
  );
  const orgs = { assertOrgRole: vi.fn(() => Promise.resolve()) };
  const service = new PhasesService(supabase as never, {} as never, undefined, orgs as never);
  return { service, supabase, orgs };
}

/** The refusal's words: each way out, and what shuts once a bout of the round has started. */
const LAST_UPPER =
  'This is the only Upper Pool of pool round 2: draw the round again, or delete the whole round. ' +
  "Once a bout of the round has started, the round can no longer be deleted, and only the organisation's " +
  'owner can draw it again: the results of its fought bouts are then lost.';

const refusalOf = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as { code?: string; message: string };
};
const poolsDeleted = (supabase: ReturnType<typeof world>['supabase']) =>
  writesTo(supabase, 'pools').map((write) => [write.op, write.filters[0]?.args]);

describe('deletePool — the only Upper Pool of a drawn round with levels', () => {
  it('is refused (409 last_upper_pool) while a Lower Pool stays, and nothing is written', async () => {
    const { service, supabase } = world({ tiers: ['upper', 'lower'] });
    expect(await refusalOf(service.deletePool('pool-2', 'u-1'))).toEqual({
      code: 'last_upper_pool',
      message: LAST_UPPER,
    });
    expect(supabase.writes).toEqual([]);
  });

  it("reads the round's Pools by level, of its own phase alone", async () => {
    const { service, supabase } = world({ tiers: ['upper', 'lower'] });
    await refusalOf(service.deletePool('pool-2', 'u-1'));
    expect(selectsFor(supabase.from, 'pools').at(-1)).toBe('id, tier');
    // Its context, the count of the round's Pools, then this read.
    expect(filtersFor(supabase.from, 'pools', 'eq')).toEqual([
      ['id', 'pool-2'],
      ['phase_id', 'r2'],
      ['phase_id', 'r2'],
    ]);
  });

  it.each<[string, World, string]>([
    ['another Upper Pool stays', { tiers: ['upper', 'upper', 'lower'] }, 'pool-2'],
    ['a Lower Pool, the only one', { tiers: ['upper', 'lower'] }, 'pool-3'],
    ['a round with no level', { tiers: [null, null] }, 'pool-2'],
    ['a round prepared and not drawn', { tiers: ['upper', 'lower'], drawnAt: null }, 'pool-2'],
  ])('is deleted as before: %s', async (_case, at, poolId) => {
    const { service, supabase } = world(at);
    await service.deletePool(poolId, 'u-1');
    expect(poolsDeleted(supabase)).toEqual([['delete', ['id', poolId]]]);
  });

  it('round 1 has no level, and its levels are not read', async () => {
    const { service, supabase } = world({ tiers: [null, null], round: 1, drawnAt: null });
    await service.deletePool('pool-2', 'u-1');
    expect(selectsFor(supabase.from, 'pools')).not.toContain('id, tier');
  });

  it("the round's last Pool of all still goes, an Upper one too", async () => {
    const { service, supabase } = world({ tiers: ['upper'] });
    await service.deletePool('pool-2', 'u-1');
    expect(poolsDeleted(supabase)).toEqual([['delete', ['id', 'pool-2']]]);
  });

  it('the role is asked first, then the fought bouts, as before', async () => {
    const stranger = world({ tiers: ['upper', 'lower'] });
    stranger.orgs.assertOrgRole.mockRejectedValue(new ForbiddenException());
    await expect(stranger.service.deletePool('pool-2', 'u-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const started = world({ tiers: ['upper', 'lower'], fought: ['pool-2'] });
    const refusal = await refusalOf(started.service.deletePool('pool-2', 'u-1'));
    expect(refusal.message).toContain('Pool is locked because scoring has started');
  });
});

describe('the ways out the refusal names', () => {
  it('the whole round is deleted, its Pools and its phase', async () => {
    const { service, supabase } = world({ tiers: ['upper', 'lower'] });
    await service.deleteAllPools(T, 'u-1', 2);
    expect(writesTo(supabase, 'pools').map((write) => write.op)).toEqual(['delete']);
    expect(writesTo(supabase, 'phases').map((write) => write.filters[0]?.args)).toEqual([
      ['id', 'r2'],
    ]);
  });

  // The words' second half (S7 review, m2): a Lower bout has started, this Pool's have not. The
  // draw again is then the owner's alone, naming the count (`draw-round.check-refusals.test.ts`).
  it.each(['running', 'paused', 'completed'])(
    'a Lower bout %s: the Pool is still refused, and the whole round is refused too',
    async (status) => {
      const { service, supabase } = world({
        tiers: ['upper', 'lower'],
        fought: ['pool-3'],
        status,
      });
      expect(await refusalOf(service.deletePool('pool-2', 'u-1'))).toEqual({
        code: 'last_upper_pool',
        message: LAST_UPPER,
      });
      const whole = await refusalOf(service.deleteAllPools(T, 'u-1', 2));
      expect(whole.message).toBe(
        'Pools are locked because scoring has started in at least one match.',
      );
      expect(supabase.writes).toEqual([]);
    },
  );

  it('a draw with no Upper Pool left makes the one it needs: a round not drawn loses nothing', () => {
    const lower: RoundPool = {
      poolId: 'pool-3',
      name: 'Pool 3',
      sortOrder: 2,
      tier: 'lower',
      bouts: [],
    };
    const entrants = (...ids: string[]) => ids.map((entrantId) => ({ entrantId, clubId: null }));
    const { writes } = drawInto([lower], {
      dto: { how: 'balanced', keepMetApart: false, keepClubsApart: false },
      tiered: true,
      upper: entrants('ann', 'ben'),
      lower: entrants('cleo', 'dan'),
      met: null,
      first: 2,
    });
    expect(writes.pools.map(({ poolId, name, tier }) => [poolId, name, tier])).toEqual([
      [null, 'Pool 2', 'upper'],
      ['pool-3', 'Pool 3', 'lower'],
    ]);
  });
});
