import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  type mockSupabase,
  scopedTo,
  selectsFor,
  writesTo,
  type ChainResult,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  boutsTable,
  makeService,
  MADE_AT,
  NO_ANSWER,
  NO_ROWS,
  seat,
  SEATS,
  TIMEOUT,
} from './phases.pool-faults.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(captureApiException).mockClear();
});

/** The read of Ada's seats: she sits in Pool 1. */
const ADA_IN_POOL_1: ChainResult = { data: [SEATS[0]], error: null };
const reported = () => vi.mocked(captureApiException).mock.calls;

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

  it.each([
    ["the Pool's seats", { pool_members: [ADA_IN_POOL_1, NO_ANSWER, NO_ROWS] }, 'pool_members'],
    [
      "the entrant's bouts",
      { pool_members: [ADA_IN_POOL_1, NO_ROWS], matches: [NO_ROWS, NO_ANSWER, NO_ROWS] },
      'matches',
    ],
  ])('a failed read of %s is a fault, and her seat in Pool 1 stays', async (_, seed, table) => {
    quietFailedCalls();
    const { service, supabase } = makeService(seed);

    await expect(service.addPoolMember('pool-2', 'reg-ada', 'user-1')).rejects.toThrow(
      new OwnWordsError(`the read of ${table}: no code`),
    );
    expect(supabase.writes).toEqual([]);
  });

  it('a failed read of the seats left is a fault, and nothing is written', async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({ pool_members: [TIMEOUT, NO_ROWS] });

    await expect(service.removePoolMember('pool-1', 'reg-ben', 'user-1')).rejects.toThrow(
      new OwnWordsError('the read of pool_members: query_canceled (57014)'),
    );
    expect(supabase.writes).toEqual([]);
  });

  it('a failed write of a seat number is reported, and the bouts are made', async () => {
    quietFailedCalls();
    // Ada goes; Ben and a newcomer are left at seats 2 and 3, and Ben's move to 1 fails.
    const seats = [SEATS[0], seat('reg-ben', 2, 'pool-1'), seat('reg-eve', 3, 'pool-1')];
    const { service, supabase } = makeService({
      pool_members: [{ data: seats, error: null }, NO_ANSWER, NO_ROWS],
    });

    await service.removePoolMember('pool-1', 'reg-ada', 'user-1');

    expect(boutsMade(supabase).map((write) => write.row)).toEqual([
      [
        expect.objectContaining({
          red_registration_id: 'reg-ben',
          blue_registration_id: 'reg-eve',
        }),
      ],
    ]);
    expect(reported()).toEqual([
      [new OwnWordsError('the write of pool_members: no code'), { door: 'phases/pool-seats' }],
    ]);
  });
});

/**
 * There is no transaction: a move that stopped half-way is finished by a second call (the Pools page
 * sends it). The Pools it must make again are found by the bouts that still name the entrant.
 */
describe('a second call finishes a move that stopped half-way', () => {
  const bout = (id: string, poolId: string, red: string, blue: string): SupabaseRow => ({
    id,
    phase_id: 'phase-1',
    pool_id: poolId,
    red_registration_id: red,
    blue_registration_id: blue,
  });
  const POOL_1_BOUT = bout('m-1', 'pool-1', 'reg-ada', 'reg-ben');
  const POOL_2_BOUT = bout('m-2', 'pool-2', 'reg-cleo', 'reg-dan');
  const ADA_IN_2 = [seat('reg-ben', 2, 'pool-1'), ...SEATS.slice(2), seat('reg-ada', 3, 'pool-2')];
  const ADA_NOWHERE = ADA_IN_2.slice(0, 3);
  /** The Pools whose older bouts went. A Pool of one seat has no new bout to be older than. */
  const remade = (supabase: ReturnType<typeof mockSupabase>) =>
    writesTo(supabase, 'matches')
      .filter((write) => write.op === 'delete')
      .map((write) => scopedTo(write, 'pool_id'));
  const seatsWritten = (supabase: ReturnType<typeof mockSupabase>) =>
    writesTo(supabase, 'pool_members').filter((write) => write.op !== 'update');

  it('she is seated in Pool 2, which has none of her bouts, and Pool 1 still has one', async () => {
    const { service, supabase } = makeService({
      pool_members: { rows: ADA_IN_2 },
      matches: boutsTable([POOL_1_BOUT, POOL_2_BOUT]),
    });

    await expect(service.addPoolMember('pool-2', 'reg-ada', 'user-1')).resolves.toMatchObject({
      moved: true,
    });

    expect(seatsWritten(supabase)).toEqual([]);
    expect(remade(supabase)).toEqual(['pool-2', 'pool-1']);
    expect(filtersFor(supabase.from, 'matches', 'lt')).toEqual([['created_at', MADE_AT]]);
    expect(selectsFor(supabase.from, 'matches')).toContain('created_at');
    expect(selectsFor(supabase.from, 'matches')).toContain('pool_id');
    expect(filtersFor(supabase.from, 'matches', 'or')).toEqual([
      ['red_registration_id.eq.reg-ada,blue_registration_id.eq.reg-ada'],
    ]);
  });

  it('she sits nowhere, and Pool 1 still has one of her bouts', async () => {
    const { service, supabase } = makeService({
      pool_members: { rows: ADA_NOWHERE },
      matches: boutsTable([POOL_1_BOUT, POOL_2_BOUT]),
    });

    await service.addPoolMember('pool-2', 'reg-ada', 'user-1');

    expect(seatsWritten(supabase).map((write) => write.op)).toEqual(['insert']);
    expect(remade(supabase)).toEqual(['pool-2', 'pool-1']);
  });

  it('her bouts are in: a second call changes nothing', async () => {
    const { service, supabase } = makeService({
      pool_members: { rows: ADA_IN_2 },
      matches: {
        rows: [
          POOL_2_BOUT,
          bout('m-3', 'pool-2', 'reg-cleo', 'reg-ada'),
          bout('m-4', 'pool-2', 'reg-dan', 'reg-ada'),
        ],
      },
    });

    await expect(service.addPoolMember('pool-2', 'reg-ada', 'user-1')).resolves.toMatchObject({
      moved: false,
    });
    expect(supabase.writes).toEqual([]);
    // The bouts that name her, then how many the Pool holds.
    expect(selectsFor(supabase.from, 'matches').slice(-2)).toEqual(['pool_id', 'id']);
    expect(filtersFor(supabase.from, 'matches', 'eq').at(-1)).toEqual(['pool_id', 'pool-2']);
  });

  it("a failed count of the Pool's bouts is a fault, never two sets called done", async () => {
    quietFailedCalls();
    const { service, supabase } = makeService({
      pool_members: { rows: ADA_IN_2 },
      matches: [NO_ROWS, { data: [{ pool_id: 'pool-2' }], error: null }, TIMEOUT],
    });

    await expect(service.addPoolMember('pool-2', 'reg-ada', 'user-1')).rejects.toThrow(
      new OwnWordsError('the read of matches: query_canceled (57014)'),
    );
    expect(supabase.writes).toEqual([]);
  });

  it('she is alone in her Pool, so it has no bout to make', async () => {
    const { service, supabase } = makeService({
      pool_members: { rows: [...SEATS.slice(1), seat('reg-eve', 1, 'pool-2')].slice(-1) },
    });

    await expect(service.addPoolMember('pool-2', 'reg-eve', 'user-1')).resolves.toMatchObject({
      moved: false,
    });
    expect(supabase.writes).toEqual([]);
  });
});
