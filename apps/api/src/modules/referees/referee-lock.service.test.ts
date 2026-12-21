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
  LAST_BOUT,
  makeService,
  OVER,
  ROWS,
  UNDER_WAY,
} from './referee-lock.fixtures';
import { RefereeLockService } from './referee-lock.service';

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

  it('asks the moved message after the lock message, and before the alerts set again (K3)', async () => {
    // Paul's rows changed: the lock message tells him.
    const { service, steps } = makeService(ROWS, [], { a: OVER, b: OVER });
    await service.lock('event-1', []);
    expect(steps).toEqual(['message d', 'moved d true', 'own d', 'followers d']);

    // They did not: no lock message, and the moved one is asked.
    const quiet = makeService(ROWS, [], { a: OVER, b: OVER });
    quiet.message.mockImplementationOnce(async (id) => {
      quiet.steps.push(`message ${id}`);
      return false;
    });
    await quiet.service.lock('event-1', []);
    expect(quiet.steps).toEqual(['message d', 'moved d false', 'own d', 'followers d']);
  });

  it('asks the moved message when the lock message failed: that one told nobody', async () => {
    const made = makeService(ROWS, [], { a: OVER, b: OVER });
    made.message.mockRejectedValueOnce(new OwnWordsError('the queue is away'));
    await expect(made.service.lock('event-1', [])).resolves.toMatchObject({ notTold: 1 });
    expect(made.moved.mock.calls).toEqual([['d', false]]);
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
  await expect(service.unlock('event-1')).resolves.toEqual({ reopened: 1001 });
});
