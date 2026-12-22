import { afterEach, describe, expect, it, vi } from 'vitest';
import { writesTo, type ChainResult, type TableSeed } from '../../common/testing/supabase-chain';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { makeService, NO_ANSWER, NO_ROWS, pool, T, TIMEOUT } from './phases.pool-faults.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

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

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(captureApiException).mockClear();
});

const reported = () => vi.mocked(captureApiException).mock.calls;

describe('deletePool — a failed call never deletes the Pool phase', () => {
  /** The Pool read by its context, then its delete, then the read of the Pools left. */
  const POOL_1: ChainResult = { data: pool('pool-1'), error: null };
  /** The count of its phase's Pools, read before the delete: Pool 1 is the last. */
  const LAST: ChainResult = { data: null, count: 1, error: null };

  it('deletes the phase when the last Pool goes (the fixture the cases below break)', async () => {
    const { service, supabase } = makeService({ pools: [POOL_1, LAST, NO_ROWS, NO_ROWS] });

    await service.deletePool('pool-1', 'user-1');

    expect(writesTo(supabase, 'phases').map((write) => write.op)).toEqual(['delete']);
  });

  // The Pool is gone by then, and a second press would answer "Pool not found".
  it('a failed read of the Pools left is reported, never "none left": Pool 2 and its bouts stay', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({ pools: [POOL_1, LAST, NO_ROWS, TIMEOUT, NO_ROWS] });

    await service.deletePool('pool-1', 'user-1');

    expect(writesTo(supabase, 'phases')).toEqual([]);
    expect(reported()).toEqual([
      [
        new OwnWordsError('the read of pools: query_canceled (57014)'),
        { door: 'phases/pool-delete' },
      ],
    ]);
  });

  it('a failed delete of the empty phase is reported', async () => {
    quietFailedCalls();
    // The round's phases are read first (0315: the lock of a later round drawn), then the delete.
    const ROUND_1: ChainResult = {
      data: [{ id: 'phase-1', round: 1, drawn_at: null }],
      error: null,
    };
    const { service } = makeService({
      pools: [POOL_1, LAST, NO_ROWS, NO_ROWS],
      phases: [ROUND_1, NO_ANSWER, NO_ROWS],
    });

    await service.deletePool('pool-1', 'user-1');

    expect(reported()).toEqual([
      [new OwnWordsError('the write of phases: no code'), { door: 'phases/pool-delete' }],
    ]);
  });
});

describe('deletePool — the last Pool of a round a later round stands on', () => {
  it('is refused (409 later_round_exists), and nothing is written', async () => {
    const { service, supabase } = makeService({
      pools: [
        { data: pool('pool-1'), error: null },
        { data: null, count: 1, error: null },
      ],
      phases: [
        {
          data: [
            { id: 'phase-1', round: 1, drawn_at: null },
            { id: 'phase-2', round: 2, drawn_at: null },
          ],
          error: null,
        },
      ],
    });

    const error = await service.deletePool('pool-1', 'user-1').catch((e: unknown) => e);

    expect((error as { getResponse?: () => unknown }).getResponse?.()).toMatchObject({
      code: 'later_round_exists',
    });
    expect(supabase.writes).toEqual([]);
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
          phase_id: 'phase-1',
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

  // SQL answers the labels as text, so M10 comes before M2.
  it("lists a Pool's bouts by their number, a bout with none last", async () => {
    const bouts = [null, 'L1-P1-M10', 'L1-P1-M2', 'M1'].map((label, n) => ({
      match_id: `m-${n}`,
      tournament_id: T,
      phase_id: 'phase-1',
      phase_type: 'pool',
      pool_id: 'pool-1',
      status: 'scheduled',
      match_number_label: label,
    }));
    const { service } = makeService(seed({ vw_tournament_query_matches: { rows: bouts } }));

    const [first] = await service.listPoolsWithMatches(T);

    const listed = first!.matches as Array<{ match_number_label: string | null }>;
    expect(listed.map((m) => m.match_number_label)).toEqual(['M1', 'L1-P1-M2', 'L1-P1-M10', null]);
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
