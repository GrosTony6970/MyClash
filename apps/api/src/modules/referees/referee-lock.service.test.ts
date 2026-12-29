/**
 * Who the lock tells (ADR-019): the duties with a bout still to come, one by one, and how many could not be
 * told. What it would do, asked before it, is `referee-lock.check.test.ts`'s; the rest of the lock, behind
 * its route, `auto-assign.controller.test.ts`'s.
 */
import { ConflictException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall } from '../../common/testing/failing-call';
import { type SupabaseRow, writesTo } from '../../common/testing/supabase-chain';
import { bout, POOL_A, refusal, unit, world } from './assignment-board.crew-writes.fixtures';
import {
  conflict,
  duty,
  inPool,
  LAST_BOUT,
  makeService,
  OVER,
  ROWS,
  UNDER_WAY,
} from './referee-lock.fixtures';
import { RefereeLockService } from './referee-lock.service';
import type { DutyStanding } from './unit-places';

let warn: MockInstance<Logger['warn']>;
beforeEach(() => {
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

describe('whom the lock tells', () => {
  it('a duty with no bout still to come is locked, and its referee is not told', async () => {
    const standing = { a: LAST_BOUT, b: OVER };
    const { service, own, followers, message } = makeService(ROWS, [], standing);
    await expect(service.lock('event-1', [])).resolves.toEqual({
      confirmed: 5,
      notificationsScheduled: 1,
      notTold: 0,
    });
    for (const send of [own, followers, message]) {
      expect(send.mock.calls.map(([id]) => id)).toEqual(['d']);
    }
  });

  it('a duty under way with bouts still to come is told, by every row that holds it', async () => {
    const { service, own, followers, message } = makeService(ROWS, [], { a: OVER, b: UNDER_WAY });
    await service.lock('event-1', []);
    for (const send of [own, followers]) expect(send.mock.calls).toEqual([['b'], ['d']]);
    expect(message.mock.calls).toEqual([
      ['b', { about: { duty: 'pool:pool-2|table|marc', rowIds: ['b', 'c'] } }],
      ['d', { about: { duty: 'pool:pool-2|director|paul', rowIds: ['d'] } }],
    ]);
  });

  it('a duty with no bout to come never refuses the lock, nor is it in the list of one that does', async () => {
    const all = [conflict('impossible', 'paul'), conflict('impossible', 'marc')];
    const quiet = makeService(ROWS, all, { 'paul-row': OVER, 'marc-row': LAST_BOUT });
    await expect(quiet.service.lock('event-1', [])).resolves.toMatchObject({ confirmed: 5 });

    const { service, supabase } = makeService(ROWS, all, {
      'marc-row': LAST_BOUT,
      'paul-row': UNDER_WAY,
    });
    const refusal = await service.lock('event-1', []).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(ConflictException);
    expect((refusal as ConflictException).getResponse()).toMatchObject({
      code: 'referee_lock_impossible',
      message: '1 referee assignment(s) break a rule that has no override',
      conflicts: [{ personId: 'paul' }],
    });
    expect(writesTo(supabase, 'referee_assignments')).toEqual([]);
  });

  it('asks the moved message first, before the alerts are set again, and the lock message too (K3b)', async () => {
    const { service, steps, moved } = makeService(ROWS, [], { a: OVER, b: OVER });
    await service.lock('event-1', []);
    expect(steps).toEqual(['moved d', 'message d', 'own d', 'followers d']);
    expect(moved.mock.calls).toEqual([['d']]);
  });

  it.each(['own', 'followers', 'message', 'moved'] as const)(
    'a failed send (%s) is counted and logged: the lock stands, and the others are told',
    async (which) => {
      const made = makeService(ROWS);
      made[which].mockRejectedValueOnce(new OwnWordsError('the queue is away'));
      await expect(made.service.lock('event-1', [])).resolves.toEqual({
        confirmed: 5,
        notificationsScheduled: 2,
        notTold: 1,
      });
      expect(made.message).toHaveBeenCalledTimes(3);
      expect(warn.mock.calls).toEqual([
        ['Lock of duty a: a message or an alert was not sent: the queue is away'],
      ]);
    },
  );

  it('tells every duty of an Event that has more than one page of them', async () => {
    const rows = Array.from({ length: 1001 }, (_, n) =>
      duty(`d-${1000 + n}`, `gp-${n}`, { pool: `p-${n}` }),
    );
    const { service, message } = makeService(rows);
    await expect(service.lock('event-1', [])).resolves.toEqual({
      confirmed: 1001,
      notificationsScheduled: 1001,
      notTold: 0,
    });
    expect(message).toHaveBeenCalledTimes(1001);
  });

  it('a duty written between the read and the lock is locked and not told: it says so', async () => {
    const { service, supabase } = makeService(ROWS);
    failCall(supabase.from, {
      table: 'referee_assignments',
      verb: 'update',
      answer: { data: null, error: null, count: 7 },
    });
    await expect(service.lock('event-1', [])).resolves.toEqual({
      confirmed: 7,
      notificationsScheduled: 3,
      notTold: 2,
    });
  });

  it('a lock another one overtook tells nobody: the other one did', async () => {
    const { service, supabase, own, followers, message } = makeService(ROWS);
    failCall(supabase.from, {
      table: 'referee_assignments',
      verb: 'update',
      answer: { data: null, error: null, count: 0 },
    });
    await expect(service.lock('event-1', [])).resolves.toEqual({
      confirmed: 0,
      notificationsScheduled: 0,
      notTold: 0,
    });
    for (const send of [own, followers, message]) expect(send).not.toHaveBeenCalled();
  });

  it('an unreadable list locks nothing', async () => {
    const { service, supabase, message } = makeService(ROWS);
    failCall(supabase.from, { table: 'referee_assignments', verb: 'select' });
    await expect(service.lock('event-1', [])).rejects.toThrow('the read of referee_assignments');
    expect(writesTo(supabase, 'referee_assignments')).toEqual([]);
    expect(message).not.toHaveBeenCalled();
  });
});

/** Over the real board. Eve has refereed bout 1 of Pool A, and her own fight moves onto bout 4. */
describe('a duty under way whose clash is on a bout that still waits', () => {
  const row = (on: { pool?: string; match?: string }) => ({
    id: `eve-${on.match ?? on.pool}`,
    person_id: 'eve',
    pool_id: on.pool ?? null,
    match_id: on.match ?? null,
    role: 'table',
    status: 'assigned',
    auto_assigned: false,
    conflicts_jsonb: [],
  });
  const herFight = unit('pool-b', 'pool', [
    { ...bout('m-9', '10:15', 'reg-dan', 'reg-eve'), liceId: 'lice-2' },
  ]);
  const lockOf = (assignments: SupabaseRow[], ...statuses: string[]) => {
    const { service: board, db } = world({ pools: [POOL_A(statuses), herFight], assignments });
    const lock = new RefereeLockService(db as never, {} as never, {} as never, {} as never, board);
    return { db, asked: () => lock.lock('event-1', []) };
  };

  it.each<[string, SupabaseRow[]]>([
    ['one row on the whole Pool', [row({ pool: 'pool-a' })]],
    ['a row per bout', ['m-1', 'm-3', 'm-4'].map((match) => row({ match }))],
  ])('refuses the lock, held by %s, and no more once her last bout runs', async (_, rows) => {
    const { asked, db } = lockOf(rows, 'completed');
    expect(await refusal(asked())).toMatchObject({
      code: 'referee_lock_impossible',
      conflicts: [
        {
          personId: 'eve',
          unitId: 'pool-a',
          progress: 'started',
          reasons: expect.arrayContaining([
            expect.objectContaining({ code: 'fights_overlap', level: 'impossible' }),
          ]),
        },
      ],
    });
    expect(writesTo(db, 'referee_assignments')).toEqual([]);

    for (const last of ['running', 'completed']) {
      const done = lockOf(rows, 'completed', 'completed', 'completed', last);
      await expect(done.asked()).resolves.toMatchObject({ confirmed: 0 });
    }
  });
});

it('the unlock counts every row it reopened, past the page the server answers', async () => {
  const rows = Array.from({ length: 1001 }, (_, n) =>
    duty(`d-${1000 + n}`, 'zoe', { pool: `p-${n}` }, { status: 'confirmed' }),
  );
  const { service } = makeService(rows);
  // One turn of it: this double keeps its rows as they were, and the turns are the next test's.
  await expect(service['openLocked']('event-1')).resolves.toBe(1001);
});

it('the unlock asks again, for a duty made while it waited (0365), and stops when none is left', async () => {
  const { service } = makeService([]);
  const counts = [9, 1, 0, 5];
  const openLocked = vi.spyOn(service as never, 'openLocked') as unknown as {
    mockImplementation: (answer: () => Promise<number>) => { mock: { calls: unknown[] } };
  };
  const asked = openLocked.mockImplementation(async () => counts.shift()!);
  await expect(service.unlock('event-1')).resolves.toEqual({ reopened: 10 });
  expect(asked.mock.calls).toHaveLength(3);
});

/** UX U4: one assignment on a locked board. The write is one database transaction (0365), given here. */
describe('an assignment through the lock', () => {
  const PICK = { poolId: 'pool-1', role: 'table', personId: 'marc' } as never;
  const marcs = (status: string) => duty('new', 'marc', { pool: 'pool-1' }, { status });
  /** The Event before, and Marc's duty once the write has run. */
  function board(status: 'assigned' | 'confirmed', standing: Record<string, DutyStanding> = {}) {
    const rows: SupabaseRow[] = [
      duty('a', 'paul', { pool: 'pool-1' }, { status }),
      duty('z', 'zoe', { pool: 'pool-3' }, { status }),
    ];
    const made = makeService(rows, [conflict('impossible', 'zoe')], standing);
    made.writeManual.mockImplementation(async () => void rows.push(marcs(status)));
    return { ...made, rows };
  }
  const told = ({ message }: ReturnType<typeof board>) => message.mock.calls.map(([id]) => id);

  it('writes through the lock in one call, and tells the new referee alone', async () => {
    const made = board('confirmed');
    await expect(made.service.assignThroughLock('event-1', PICK)).resolves.toEqual({
      ...{ locked: true, notTold: 0 },
    });
    expect(made.writeManual).toHaveBeenCalledWith('event-1', PICK, true);
    // The service opens and locks nothing itself: a failure between two calls left the Event open.
    expect(writesTo(made.supabase, 'referee_assignments')).toEqual([]);
    expect(told(made)).toEqual(['new']);
  });

  it("leaves the new duty of another change at the same moment to that change's own message", async () => {
    const made = board('confirmed');
    made.writeManual.mockImplementation(async () => {
      // Marie gives Pool 1 to Marc while Tom gives Pool 7 to Léa.
      made.rows.push(marcs('confirmed'));
      made.rows.push(duty('theirs', 'lea', { pool: 'pool-7' }, { status: 'confirmed' }));
      made.rows.push(duty('same', 'lea', { pool: 'pool-1' }, { status: 'confirmed' }));
    });
    await made.service.assignThroughLock('event-1', PICK);
    expect(told(made)).toEqual(['new']);
  });

  it('tells the one who leaves some bouts of the Pool: their duty is another one now', async () => {
    const made = board('confirmed');
    made.writeManual.mockImplementation(async () => {
      made.rows.splice(0, 1);
      made.rows.push(marcs('confirmed'));
      made.rows.push(duty('left', 'paul', inPool('pool-1'), { status: 'confirmed' }));
    });
    await made.service.assignThroughLock('event-1', PICK);
    expect(told(made).sort()).toEqual(['left', 'new']);
  });

  it('a refusal tells nobody, and says why', async () => {
    const made = board('confirmed');
    made.writeManual.mockRejectedValueOnce(new ConflictException('fights at that time'));
    await expect(made.service.assignThroughLock('event-1', PICK)).rejects.toThrow(
      'fights at that time',
    );
    expect(told(made)).toEqual([]);
  });

  it('tells the new referee when their standing cannot be read: the duty is saved', async () => {
    const made = board('confirmed');
    made.checkEvent.mockRejectedValueOnce(new Error('connection reset'));
    await expect(made.service.assignThroughLock('event-1', PICK)).resolves.toMatchObject({
      notTold: 0,
    });
    expect(told(made)).toEqual(['new']);
  });

  it('counts one not told when the message fails, or when the new duty cannot be read', async () => {
    const queue = board('confirmed');
    queue.message.mockRejectedValueOnce(new OwnWordsError('the queue is away'));
    await expect(queue.service.assignThroughLock('event-1', PICK)).resolves.toMatchObject({
      notTold: 1,
    });
    const read = board('confirmed');
    read.writeManual.mockImplementation(async () =>
      failCall(read.supabase.from, { table: 'referee_assignments', verb: 'select' }),
    );
    await expect(read.service.assignThroughLock('event-1', PICK)).resolves.toMatchObject({
      notTold: 1,
    });
  });

  it('tells nobody of a duty with no bout to come', async () => {
    const made = board('confirmed', { new: OVER });
    await made.service.assignThroughLock('event-1', PICK);
    expect(told(made)).toEqual([]);
  });

  it('on a board nobody locked tells nobody: the next lock does', async () => {
    const made = board('assigned');
    await made.service.assignThroughLock('event-1', PICK);
    expect(told(made)).toEqual([]);
  });
});
