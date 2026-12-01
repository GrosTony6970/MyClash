import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mockSupabase,
  writesTo,
  type ChainResult,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { PhasesService } from './phases.service';
import { withStampedRules } from './match-rules.fixtures';

/**
 * Ruling 1162: the Pool doors read and wrote without looking at the error. A failed read then
 * looked like "nothing there". The worst: deleting one Pool read its phase's other Pools after
 * the delete, and a fault read as "none left", so the phase was deleted, and every other Pool
 * and Pool bout with it (the foreign keys cascade). Each case fails one call as PostgREST answers
 * it (`{ data: null, error }`, resolved).
 *
 * Longsword (t-1) has one Pool phase with two Pools: Ada and Ben sit in Pool 1, Cleo and Dan in
 * Pool 2. Nothing is fought yet.
 */

const T = 't-1';
const TF = { ruleset_code: 'TF_v1', ruleset_version: '1.1.0' };
/** A statement timeout, as PostgREST answers it. */
const TIMEOUT: ChainResult = {
  data: null,
  error: { code: '57014', message: 'canceling statement due to statement timeout' },
};
/** A fetch that failed: supabase-js answers it with no code. */
const NO_ANSWER: ChainResult = { data: null, error: { message: 'fetch failed' } };
const NO_ROWS: ChainResult = { data: [], error: null };

const pool = (id: 'pool-1' | 'pool-2'): SupabaseRow => ({
  id,
  name: id === 'pool-1' ? 'Pool 1' : 'Pool 2',
  phase_id: 'phase-1',
  sort_order: id === 'pool-1' ? 0 : 1,
  phases: {
    id: 'phase-1',
    tournament_id: T,
    tournaments: {
      event_id: 'event-1',
      weapon: null,
      entrant_kind: 'individual',
      events: { organization_id: 'org-1' },
    },
  },
});
const seat = (registrationId: string, seed: number, poolId: string): SupabaseRow => ({
  id: `pm-${registrationId}`,
  pool_id: poolId,
  registration_id: registrationId,
  team_id: null,
  seed,
  pools: { phase_id: 'phase-1', phases: { tournament_id: T } },
});
const SEATS = [
  seat('reg-ada', 1, 'pool-1'),
  seat('reg-ben', 2, 'pool-1'),
  seat('reg-cleo', 1, 'pool-2'),
  seat('reg-dan', 2, 'pool-2'),
];

function makeService(seed: Record<string, TableSeed>) {
  const supabase = mockSupabase(
    ...withStampedRules({
      pools: { rows: [pool('pool-1'), pool('pool-2')] },
      phases: { rows: [{ id: 'phase-1', tournament_id: T, type: 'pool', tournaments: TF }] },
      tournaments: {
        rows: [
          {
            id: T,
            ...TF,
            event_id: 'event-1',
            weapon: null,
            events: { organization_id: 'org-1' },
          },
        ],
      },
      matches: { rows: [] },
      registrations: {
        rows: ['reg-ada', 'reg-ben', 'reg-cleo', 'reg-dan', 'reg-eve'].map((id) => ({
          id,
          tournament_id: T,
          status: 'registered',
        })),
      },
      pool_members: { rows: SEATS },
      ...seed,
    }),
  );
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
  );
  return { service, supabase };
}

afterEach(() => {
  vi.restoreAllMocks();
});

const boutsMade = (supabase: ReturnType<typeof mockSupabase>) =>
  writesTo(supabase, 'matches').filter((write) => write.op === 'insert');

describe('a Pool member added, moved or removed — a failed call stops the edit', () => {
  it('seats Eve in Pool 2 when every call answers (the fixture the cases below break)', async () => {
    const { service, supabase } = makeService({});

    await expect(service.addPoolMember('pool-2', 'reg-eve', 'user-1')).resolves.toEqual({
      poolId: 'pool-2',
      registrationId: 'reg-eve',
      moved: true,
    });
    expect(writesTo(supabase, 'pool_members').map((write) => write.row)).toEqual([
      { pool_id: 'pool-2', registration_id: 'reg-eve', seed: 3 },
    ]);
  });

  it('a failed read of the Registration is a fault, not "Registration not found"', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({ registrations: TIMEOUT });

    await expect(service.addPoolMember('pool-2', 'reg-eve', 'user-1')).rejects.toThrow(
      new OwnWordsError('the read of registrations: query_canceled (57014)'),
    );
    expect(supabase.writes).toEqual([]);
  });

  it("a failed read of the entrant's seats is a fault: she would sit in two Pools", async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({ pool_members: [NO_ANSWER, NO_ROWS] });

    await expect(service.addPoolMember('pool-2', 'reg-ada', 'user-1')).rejects.toThrow(
      new OwnWordsError('the read of pool_members: no code'),
    );
    expect(supabase.writes).toEqual([]);
  });

  it("a failed read of the Pool's seats is a fault, and no seat is taken", async () => {
    quietFailedCalls();
    // Ada sits in Pool 1; her seat there goes; then Pool 2's seats cannot be read.
    const { service, supabase } = makeService({
      pool_members: [{ data: [SEATS[0]], error: null }, NO_ROWS, NO_ANSWER, NO_ROWS],
    });

    await expect(service.addPoolMember('pool-2', 'reg-ada', 'user-1')).rejects.toThrow(
      new OwnWordsError('the read of pool_members: no code'),
    );
    expect(writesTo(supabase, 'pool_members').map((write) => write.op)).toEqual(['delete']);
  });

  it('a failed read of the seats left is a fault, not a Pool with no bouts', async () => {
    quietFailedCalls();
    // Ben's seat goes; then the seats left cannot be read to make the bouts again.
    const { service, supabase } = makeService({ pool_members: [NO_ROWS, TIMEOUT, NO_ROWS] });

    await expect(service.removePoolMember('pool-1', 'reg-ben', 'user-1')).rejects.toThrow(
      new OwnWordsError('the read of pool_members: query_canceled (57014)'),
    );
    expect(boutsMade(supabase)).toEqual([]);
  });

  it('a failed write of a seat number is a fault', async () => {
    quietFailedCalls();
    // Ada's seat goes; Ben and a newcomer are left at seats 2 and 3, and Ben's move to 1 fails.
    const left = [seat('reg-ben', 2, 'pool-1'), seat('reg-eve', 3, 'pool-1')];
    const { service, supabase } = makeService({
      pool_members: [NO_ROWS, { data: left, error: null }, NO_ANSWER, NO_ROWS],
    });

    await expect(service.removePoolMember('pool-1', 'reg-ada', 'user-1')).rejects.toThrow(
      new OwnWordsError('the write of pool_members: no code'),
    );
    expect(boutsMade(supabase)).toEqual([]);
  });
});

describe('deletePool — a failed call never deletes the Pool phase', () => {
  /** The Pool read by its context, then its delete, then the read of the Pools left. */
  const POOL_1: ChainResult = { data: pool('pool-1'), error: null };

  it('deletes the phase when the last Pool goes (the fixture the cases below break)', async () => {
    const { service, supabase } = makeService({ pools: [POOL_1, NO_ROWS, NO_ROWS] });

    await service.deletePool('pool-1', 'user-1');

    expect(writesTo(supabase, 'phases').map((write) => write.op)).toEqual(['delete']);
  });

  it('a failed read of the Pools left is a fault, not "none left": Pool 2 and its bouts stay', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({ pools: [POOL_1, NO_ROWS, TIMEOUT, NO_ROWS] });

    await expect(service.deletePool('pool-1', 'user-1')).rejects.toThrow(
      new OwnWordsError('the read of pools: query_canceled (57014)'),
    );
    expect(writesTo(supabase, 'phases')).toEqual([]);
  });

  it('a failed delete of the empty phase is a fault', async () => {
    quietFailedCalls();
    const { service } = makeService({
      pools: [POOL_1, NO_ROWS, NO_ROWS],
      phases: [NO_ANSWER, NO_ROWS],
    });

    await expect(service.deletePool('pool-1', 'user-1')).rejects.toThrow(
      new OwnWordsError('the write of phases: no code'),
    );
  });
});

describe('deleteAllPools — a failed read stops the delete', () => {
  it('deletes the phase when every call answers', async () => {
    const { service, supabase } = makeService({});

    await service.deleteAllPools(T, 'user-1');

    expect(writesTo(supabase, 'phases').map((write) => write.op)).toEqual(['delete']);
  });

  it.each(['phases', 'tournaments'])(
    'a failed read of %s is a fault, not "no Pools" or "no organisation"',
    async (read) => {
      quietFailedCalls();
      const { service, supabase } = makeService({ [read]: NO_ANSWER });

      await expect(service.deleteAllPools(T, 'user-1')).rejects.toThrow(
        new OwnWordsError(`the read of ${read}: no code`),
      );
      expect(supabase.writes).toEqual([]);
    },
  );

  it('a failed read of the Pools is a fault, and the phase is not deleted', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({ pools: [TIMEOUT, NO_ROWS] });

    await expect(service.deleteAllPools(T, 'user-1')).rejects.toThrow(
      new OwnWordsError('the read of pools: query_canceled (57014)'),
    );
    expect(writesTo(supabase, 'phases')).toEqual([]);
  });
});

describe('addEmptyPool — a failed read stops the new Pool', () => {
  it('adds Pool 3 after the two there when every call answers', async () => {
    const { service, supabase } = makeService({
      pools: [
        { data: [{ sort_order: 0 }, { sort_order: 1 }], error: null },
        { data: { id: 'pool-3', name: 'Pool 3', sort_order: 2 }, error: null },
      ],
    });

    await expect(service.addEmptyPool(T, 'user-1')).resolves.toEqual({
      id: 'pool-3',
      name: 'Pool 3',
      sortOrder: 2,
    });
    expect(writesTo(supabase, 'pools').map((write) => write.row)).toEqual([
      { phase_id: 'phase-1', name: 'Pool 3', sort_order: 2 },
    ]);
  });

  it('a failed read of the Tournament is a fault, not "no organisation"', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({ tournaments: NO_ANSWER });

    await expect(service.addEmptyPool(T, 'user-1')).rejects.toThrow(
      new OwnWordsError('the read of tournaments: no code'),
    );
    expect(supabase.writes).toEqual([]);
  });

  it('a failed read of the Pools there is a fault, not a second "Pool 1"', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({ pools: [TIMEOUT, NO_ROWS] });

    await expect(service.addEmptyPool(T, 'user-1')).rejects.toThrow(
      new OwnWordsError('the read of pools: query_canceled (57014)'),
    );
    expect(supabase.writes).toEqual([]);
  });
});

describe('listPoolsWithMatches — a failed read is a fault, not "no Pools"', () => {
  const seed = (over: Record<string, TableSeed> = {}): Record<string, TableSeed> => ({
    vw_tournament_query_matches: {
      rows: [
        {
          match_id: 'm-1',
          tournament_id: T,
          phase_type: 'pool',
          pool_id: 'pool-1',
          red_registration_id: 'reg-ada',
          blue_registration_id: 'reg-ben',
          red_name: 'Ada Liddell',
          blue_name: 'Ben Morel',
          status: 'scheduled',
          match_number_label: 'L01-P01-M01',
        },
      ],
    },
    referee_assignments: { rows: [] },
    ...over,
  });

  it('lists both Pools and the bout of Pool 1 when every read answers', async () => {
    const { service } = makeService(seed());

    const pools = await service.listPoolsWithMatches(T);

    expect(pools.map((p) => [p.poolName, p.matches.length])).toEqual([
      ['Pool 1', 1],
      ['Pool 2', 0],
    ]);
  });

  it.each([
    { read: 'phases', what: 'the read of phases: query_canceled (57014)' },
    { read: 'tournaments', what: 'the read of tournaments: query_canceled (57014)' },
    { read: 'pools', what: 'the read of pools: query_canceled (57014)' },
    {
      read: 'vw_tournament_query_matches',
      what: 'the read of vw_tournament_query_matches: query_canceled (57014)',
    },
  ])('a failed read of $read is a fault', async ({ read, what }) => {
    quietFailedCalls();
    const { service } = makeService(seed({ [read]: TIMEOUT }));

    await expect(service.listPoolsWithMatches(T)).rejects.toThrow(new OwnWordsError(what));
  });
});
