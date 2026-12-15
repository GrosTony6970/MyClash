/**
 * A Fighter added to a Pool or removed from it: the Pool's bouts are deleted and made again, with
 * no time. A locked referee duty on that Pool starts at its earliest placed bout, so it has no
 * start any more, and its "your duty starts soon" must not ring at the old minute (operator
 * ruling 221). The Pool is named to the alert seam after its bouts changed.
 *
 * The seeded double applies no write: `pool_members` is seeded as it reads AFTER the change.
 * The new bouts go in before the old ones go (`remakePoolMatches`).
 */
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mockSupabase,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { PhasesService } from './phases.service';
import { rulesOf, withStampedRules } from './match-rules.fixtures';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

const pool = (id: string) => ({
  id,
  name: 'Pool 1',
  phase_id: 'phase-1',
  sort_order: 1,
  phases: {
    id: 'phase-1',
    tournament_id: 't-1',
    tournaments: {
      event_id: 'event-1',
      weapon: 'longsword',
      entrant_kind: 'individual',
      events: { organization_id: 'org-1' },
    },
  },
});
const member = (registrationId: string, seed: number, poolId = 'pool-1') => ({
  id: `pm-${registrationId}`,
  pool_id: poolId,
  registration_id: registrationId,
  seed,
  pools: { phase_id: 'phase-1', phases: { tournament_id: 't-1' } },
});
/** One old bout, and the time the database stamps a new one with. */
const BOUTS = {
  rows: [{ id: 'old-1', pool_id: 'pool-1' }],
  returning: { created_at: '2026-06-01T10:00:00+00:00' },
};
const PHASES = {
  rows: [
    {
      id: 'phase-1',
      tournament_id: 't-1',
      tournaments: { ruleset_code: 'TF_v1', ruleset_version: '1.0.0', ruleset_content_hash: null },
    },
  ],
};

function makeService(seed: Record<string, TableSeed>) {
  // The ruleset is read before any member write, so every story reads its phase.
  const supabase = mockSupabase(
    ...withStampedRules({
      pools: { rows: [pool('pool-0'), pool('pool-1')] },
      phases: PHASES,
      ...seed,
    }),
  );
  /** The writes of bouts that had landed each time the seam was asked. */
  const boutWritesWhenAsked: string[][] = [];
  const matchAlerts = {
    refresh: vi.fn().mockResolvedValue(undefined),
    refreshPools: vi.fn(() => {
      boutWritesWhenAsked.push(writesTo(supabase, 'matches').map((write) => write.op));
      return Promise.resolve();
    }),
  };
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn() } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    matchAlerts as never,
  );
  // Who may edit a Pool, and until when, is `phases.service.test.ts`'s.
  const doors = service as unknown as {
    assertPoolEditAuth: () => Promise<{
      tournamentId: string;
      phaseId: string;
      roundDrawn: boolean;
    }>;
    assertPoolEditable: () => Promise<void>;
  };
  // The Pool's context, as `getPoolContext` gives it: its phase names the ruleset.
  vi.spyOn(doors, 'assertPoolEditAuth').mockResolvedValue({
    tournamentId: 't-1',
    phaseId: 'phase-1',
    roundDrawn: true,
  });
  vi.spyOn(doors, 'assertPoolEditable').mockResolvedValue(undefined);
  return { service, supabase, matchAlerts, boutWritesWhenAsked };
}

describe("a Pool's members change: its referees' alerts follow (ruling 221)", () => {
  it('names the Pool once its bouts are deleted, when one Fighter is left and no bout is made', async () => {
    const { service, matchAlerts, boutWritesWhenAsked } = makeService({
      pool_members: { rows: [member('reg-2', 1)] },
      matches: BOUTS,
    });

    await service.removePoolMember('pool-1', 'reg-1', 'user-1');

    expect(matchAlerts.refreshPools.mock.calls).toEqual([[['pool-1']]]);
    expect(boutWritesWhenAsked).toEqual([['delete']]);
  });

  it('names the Pool once its new bouts are in', async () => {
    const { service, matchAlerts, boutWritesWhenAsked } = makeService({
      pool_members: { rows: [member('reg-2', 1), member('reg-3', 2)] },
      matches: BOUTS,
      phases: PHASES,
    });

    await service.removePoolMember('pool-1', 'reg-1', 'user-1');

    expect(matchAlerts.refreshPools.mock.calls).toEqual([[['pool-1']]]);
    expect(boutWritesWhenAsked).toEqual([['insert', 'delete']]);
  });

  // The ruleset is read before any write: a read that fails threw after the member and the
  // Pool's bouts were gone, and the Pool stood with no bouts.
  it('writes nothing when the ruleset of the Pool cannot be read', async () => {
    const { service, supabase } = makeService({
      pool_members: { rows: [member('reg-2', 1), member('reg-3', 2)] },
      matches: BOUTS,
      phases: { data: null, error: { message: 'connection reset' } },
    });

    await expect(service.removePoolMember('pool-1', 'reg-1', 'user-1')).rejects.toThrow(
      'The ruleset of phase phase-1 was not read: no code',
    );
    expect(supabase.writes).toEqual([]);
  });

  it('names both Pools when a Fighter moves from one to the other', async () => {
    const { service, matchAlerts } = makeService({
      registrations: { rows: [{ id: 'reg-1', status: 'registered', tournament_id: 't-1' }] },
      // reg-1 sits in pool-0 and moves to pool-1, which holds reg-2.
      pool_members: { rows: [member('reg-1', 1, 'pool-0'), member('reg-2', 1)] },
      matches: BOUTS,
    });

    await service.addPoolMember('pool-1', 'reg-1', 'user-1');

    expect(matchAlerts.refreshPools.mock.calls).toEqual([[['pool-1']], [['pool-0']]]);
  });

  it('still names the Pool when the delete of its old bouts is refused: it may have landed', async () => {
    const { service, matchAlerts } = makeService({
      pool_members: { rows: [member('reg-2', 1), member('reg-3', 2)] },
      // The read of her bouts in other Pools, the insert, the refused delete.
      matches: [
        { data: [], error: null },
        { data: [{ created_at: '2026-06-01T10:00:00+00:00' }], error: null },
        { data: null, error: { message: 'boom', code: '23503' } },
      ],
      phases: PHASES,
    });

    await expect(service.removePoolMember('pool-1', 'reg-1', 'user-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(matchAlerts.refreshPools.mock.calls).toEqual([[['pool-1']]]);
  });

  // The Pool's door read its stamp; the Tournament's rules may change before its bouts are in
  // (R3). The database re-stamps the bouts not started, so the door asks for the stamp again
  // once its bouts are in.
  it('re-stamps its new bouts with the ruleset in force once they are in', async () => {
    const { service, supabase } = makeService({
      pool_members: { rows: [member('reg-2', 1), member('reg-3', 2)] },
      matches: BOUTS,
      tournaments: {
        rows: [{ id: 't-1', ruleset_code: 'Generic_PointsCap', ruleset_version: '1' }],
      },
    });
    /** The writes of bouts that had landed each time the stamp was asked. */
    const boutWritesWhenStamped: string[][] = [];
    /** Nor is her seat gone: a Remove that stops there has re-stamped its new bouts. */
    const seatWritesWhenStamped: string[][] = [];
    const stamp = supabase.rpc.getMockImplementation()!;
    supabase.rpc.mockImplementation((name, args) => {
      boutWritesWhenStamped.push(writesTo(supabase, 'matches').map((write) => write.op));
      seatWritesWhenStamped.push(writesTo(supabase, 'pool_members').map((write) => write.op));
      return stamp(name, args);
    });

    await service.removePoolMember('pool-1', 'reg-1', 'user-1');

    expect(boutWritesWhenStamped).toEqual([[], ['insert', 'delete']]);
    expect(seatWritesWhenStamped).toEqual([[], []]);
    expect(supabase.rpc.mock.calls).toEqual([
      ['stamp_match_rules', { p_tournament_id: 't-1' }],
      ['stamp_match_rules', { p_tournament_id: 't-1' }],
    ]);
    const bouts = writesTo(supabase, 'matches')[0]?.row as SupabaseRow[];
    expect(bouts).toMatchObject([{ match_rules_id: rulesOf('t-1') }]);
    // The copy holds the pair; the bout's row carries none of its own.
    expect(bouts[0]).not.toHaveProperty('ruleset_code');
    expect(bouts[0]).not.toHaveProperty('ruleset_version');
    expect(bouts[0]).not.toHaveProperty('ruleset_content_hash');
  });

  it('never names the bouts to the bout door: the old ones are gone, the new ones have no time', async () => {
    const { service, matchAlerts } = makeService({
      pool_members: { rows: [member('reg-2', 1), member('reg-3', 2)] },
      matches: BOUTS,
      phases: PHASES,
    });

    await service.removePoolMember('pool-1', 'reg-1', 'user-1');

    expect(matchAlerts.refresh).not.toHaveBeenCalled();
  });
});
