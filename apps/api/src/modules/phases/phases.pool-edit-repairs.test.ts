/**
 * A Pool edit that stopped half-way is finished by the same press again. There is no transaction: the
 * seats are written, then each Pool's bouts are made. Each story runs on a double that APPLIES its
 * writes, so the second press starts from what the first one left.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf, type FailingCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import type { RecordedWrite, SupabaseRow } from '../../common/testing/supabase-chain';
import { makeService, seat, SEATS } from './phases.pool-faults.fixtures';

beforeEach(quietFailedCalls);
afterEach(() => vi.restoreAllMocks());

const stampOf = (tick: number) => `2026-06-01T10:00:0${tick}+00:00`;

/** The rows a write's filters scope it to; a filter not modelled throws. */
const hit = (write: RecordedWrite) => (row: SupabaseRow) =>
  write.filters.every(({ method, args: [column, value] }) => {
    const cell = row[column as string];
    if (method === 'eq') return cell === value;
    if (method === 'in') return (value as unknown[]).includes(cell);
    if (method === 'lt') return String(cell) < String(value);
    throw new Error(`filter ${method} is not applied`);
  });

const bout = (poolId: string, red: string, blue: string, tick = 0): SupabaseRow => ({
  phase_id: 'phase-1',
  pool_id: poolId,
  red_registration_id: `reg-${red}`,
  blue_registration_id: `reg-${blue}`,
  created_at: stampOf(tick),
});

/** The row as the table holds it: the database stamps a bout, and a seat carries its Pool's embed. */
const stored = (table: string, row: SupabaseRow, tick: number): SupabaseRow =>
  table === 'matches'
    ? { ...row, created_at: stampOf(tick) }
    : seat(String(row['registration_id']), row['seed'] as number, String(row['pool_id']));

function apply(write: RecordedWrite, table: SupabaseRow[], tick: number): void {
  const scoped = hit(write);
  if (write.op === 'insert') {
    const made = [write.row].flat() as SupabaseRow[];
    table.push(...made.map((row) => stored(write.table, row, tick)));
  } else if (write.op === 'delete') {
    table.splice(0, table.length, ...table.filter((row) => !scoped(row)));
  } else {
    table.filter(scoped).forEach((row) => Object.assign(row, write.row));
  }
}

/** Ada, Ben and Eve sit in Pool 1, Cleo and Dan in Pool 2, each Pool with its round robin. */
function livePools(extraBouts: SupabaseRow[] = []) {
  const rows: Record<string, SupabaseRow[]> = {
    pool_members: [...SEATS, seat('reg-eve', 3, 'pool-1')].map((row) => ({ ...row })),
    matches: [
      bout('pool-1', 'ada', 'ben'),
      bout('pool-1', 'ada', 'eve'),
      bout('pool-1', 'ben', 'eve'),
      bout('pool-2', 'cleo', 'dan'),
      ...extraBouts,
    ],
  };
  let tick = 1;
  const { service, supabase } = makeService({
    pool_members: { rows: rows['pool_members']! },
    matches: { rows: rows['matches']!, returning: () => ({ created_at: stampOf(tick) }) },
  });

  let applied = 0;
  /** The calls are awaited one by one, so a write is whole when the next call starts. */
  const settle = () => {
    for (; applied < supabase.writes.length; applied += 1) {
      const write = supabase.writes[applied]!;
      apply(write, rows[write.table]!, tick);
      if (write.op === 'insert') tick += 1;
    }
  };
  const ask = supabase.from.getMockImplementation()!;
  supabase.from.mockImplementation((table) => {
    settle();
    return ask(table);
  });

  const inPool = (table: string, poolId: string) => {
    settle();
    return rows[table]!.filter((row) => row['pool_id'] === poolId);
  };
  return { service, supabase, inPool };
}

const short = (cell: unknown) => String(cell).replace('reg-', '');
type Live = ReturnType<typeof livePools>;
const seats = (live: Live, poolId: string) =>
  live.inPool('pool_members', poolId).map((row) => short(row['registration_id']));
const bouts = (live: Live, poolId: string) =>
  live
    .inPool('matches', poolId)
    .map((row) =>
      [short(row['red_registration_id']), short(row['blue_registration_id'])].sort().join('-'),
    )
    .sort();

const POOL_1 = ['ada-ben', 'ada-eve', 'ben-eve'];
const POOL_2_WITH_ADA = ['ada-cleo', 'ada-dan', 'cleo-dan'];

describe('a move of Ada from Pool 1 to Pool 2', () => {
  const FAULTS: Array<[string, FailingCall]> = [
    ["the insert of Pool 2's new bouts", { table: 'matches', verb: 'insert', nth: 1 }],
    ["the delete of Pool 2's old bouts", { table: 'matches', verb: 'delete', nth: 1 }],
    ["the insert of Pool 1's new bouts", { table: 'matches', verb: 'insert', nth: 2 }],
    ["the delete of Pool 1's old bouts", { table: 'matches', verb: 'delete', nth: 2 }],
  ];

  it.each(FAULTS)(
    '%s fails: no Pool is left without bouts, and the same drag ends it',
    async (_, call) => {
      const live = livePools();
      const { service, supabase } = live;
      const failed = failCall(supabase.from, call);

      await expect(service.addPoolMember('pool-2', 'reg-ada', 'user-1')).rejects.toThrow(
        lostOf('the write of matches'),
      );
      expect(failed()).toBe(true);
      expect(bouts(live, 'pool-1')).not.toEqual([]);
      expect(bouts(live, 'pool-2')).not.toEqual([]);

      await expect(service.addPoolMember('pool-2', 'reg-ada', 'user-1')).resolves.toMatchObject({
        moved: true,
      });
      expect([seats(live, 'pool-1'), seats(live, 'pool-2')]).toEqual([
        ['ben', 'eve'],
        ['cleo', 'dan', 'ada'],
      ]);
      expect([bouts(live, 'pool-1'), bouts(live, 'pool-2')]).toEqual([
        ['ben-eve'],
        POOL_2_WITH_ADA,
      ]);

      // Ended: a third drag writes nothing.
      const written = supabase.writes.length;
      await expect(service.addPoolMember('pool-2', 'reg-ada', 'user-1')).resolves.toMatchObject({
        moved: false,
      });
      expect(supabase.writes).toHaveLength(written);
    },
  );
});

describe('a Fighter of no Pool seated in Pool 2', () => {
  it('the delete of its old bouts fails: the same drag takes the first set away', async () => {
    const live = livePools();
    const { service, supabase } = live;
    await service.removePoolMember('pool-1', 'reg-ada', 'user-1');
    failCall(supabase.from, { table: 'matches', verb: 'delete' });

    await expect(service.addPoolMember('pool-2', 'reg-ada', 'user-1')).rejects.toThrow(
      lostOf('the write of matches'),
    );
    expect(bouts(live, 'pool-2')).toEqual([...POOL_2_WITH_ADA, 'cleo-dan']);

    await expect(service.addPoolMember('pool-2', 'reg-ada', 'user-1')).resolves.toMatchObject({
      moved: true,
    });
    expect(bouts(live, 'pool-2')).toEqual(POOL_2_WITH_ADA);
  });
});

describe('Ada taken out of Pool 1', () => {
  const FAULTS: Array<[string, FailingCall, string, string[]]> = [
    [
      'the read of the seats',
      { table: 'pool_members', verb: 'select' },
      'the read of pool_members',
      POOL_1,
    ],
    [
      'the insert of the new bouts',
      { table: 'matches', verb: 'insert' },
      'the write of matches',
      POOL_1,
    ],
    [
      'the delete of the old bouts',
      { table: 'matches', verb: 'delete' },
      'the write of matches',
      [...POOL_1, 'ben-eve'],
    ],
    [
      'the delete of her seat',
      { table: 'pool_members', verb: 'delete' },
      'the write of pool_members',
      ['ben-eve'],
    ],
  ];

  it.each(FAULTS)(
    '%s fails: she stays on the screen, and the same press ends it',
    async (_, call, what, left) => {
      const live = livePools();
      const { service, supabase } = live;
      const failed = failCall(supabase.from, call);

      await expect(service.removePoolMember('pool-1', 'reg-ada', 'user-1')).rejects.toThrow(
        lostOf(what),
      );
      expect(failed()).toBe(true);
      expect(seats(live, 'pool-1')).toEqual(['ada', 'ben', 'eve']);
      expect(bouts(live, 'pool-1')).toEqual(left);

      await service.removePoolMember('pool-1', 'reg-ada', 'user-1');
      expect(seats(live, 'pool-1')).toEqual(['ben', 'eve']);
      expect(bouts(live, 'pool-1')).toEqual(['ben-eve']);
    },
  );

  it("another organiser's later set of bouts stays: each edit deletes the older ones only", async () => {
    const later = bout('pool-1', 'ben', 'gil', 9);
    const live = livePools([later]);
    const { service } = live;

    await service.removePoolMember('pool-1', 'reg-ada', 'user-1');

    expect(bouts(live, 'pool-1')).toEqual(['ben-eve', 'ben-gil']);
  });
});
