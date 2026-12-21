/**
 * What a lock and an unlock would do, asked before either (ADR-019): how many duties and referees, as the
 * board counts them, and the Impossible duties a lock refuses over. Then who the lock tells: the duties
 * with a bout still to come, one by one, and how many could not be told. The rest of the lock, behind its
 * route, is `auto-assign.controller.test.ts`'s.
 */
import { ConflictException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall } from '../../common/testing/failing-call';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
  writesTo,
} from '../../common/testing/supabase-chain';
import { bout, POOL_A, refusal, unit, world } from './assignment-board.crew-writes.fixtures';
import type { RefereeConflictEntry } from './assignment-board.service';
import type { DutyMessage } from './duty-units';
import { RefereeLockService } from './referee-lock.service';
import type { DutyStanding } from './unit-places';

const duty = (id: string, person: string, on: { pool?: string; match?: object }, over = {}) => ({
  id,
  event_id: 'event-1',
  person_id: person,
  role: 'table',
  scope_type: on.pool ? 'pool' : 'match',
  pool_id: on.pool ?? null,
  match_id: on.match ? `m-${id}` : null,
  matches: on.match ?? null,
  status: 'assigned',
  ...over,
});
const inPool = (pool: string, status = 'scheduled') => ({
  match: { pool_id: pool, swiss_round_id: null, lice_id: null, status },
});
const conflict = (level: 'impossible' | 'discouraged', personId: string) =>
  ({
    assignmentId: `${personId}-row`,
    personId,
    unitId: 'pool-1',
    role: 'table',
    level,
    reasons: [{ code: 'fights_overlap', level, against: { id: 'm-9' } }],
  }) as RefereeConflictEntry;

function makeService(
  rows: SupabaseRow[],
  conflicts: RefereeConflictEntry[] = [],
  standing: Record<string, DutyStanding> = {},
) {
  const supabase = mockSupabase({ referee_assignments: { rows, maxRows: 1000 } });
  const checkEvent = vi
    .fn()
    .mockResolvedValue({ conflicts, units: [], standing: new Map(Object.entries(standing)) });
  const own = vi.fn(async (_id: string) => undefined);
  const followers = vi.fn(async (_id: string) => undefined);
  const message = vi.fn(async (_id: string, _what: { about: DutyMessage }) => undefined);
  const service = new RefereeLockService(
    supabase as never,
    { scheduleRefereeAssignmentStarting: own } as never,
    { scheduleRefereeStarting: followers } as never,
    { assignmentChanged: message } as never,
    { checkEvent } as never,
  );
  return { service, supabase, own, followers, message };
}

const OVER: DutyStanding = { progress: 'over', toCome: false };
/** Its last bout runs: nothing of it is still to come. */
const LAST_BOUT: DutyStanding = { progress: 'started', toCome: false };
const UNDER_WAY: DutyStanding = { progress: 'started', toCome: true };

const ROWS = [
  duty('a', 'paul', { pool: 'pool-1' }),
  // Marc refereed Pool 2 bout by bout: one duty.
  duty('b', 'marc', inPool('pool-2')),
  duty('c', 'marc', inPool('pool-2')),
  duty('d', 'paul', inPool('pool-2'), { role: 'director' }),
  // On a voided bout: no duty.
  duty('e', 'lea', inPool('pool-2', 'voided')),
  duty('told', 'zoe', { pool: 'pool-3' }, { status: 'confirmed' }),
  duty('far', 'zoe', { pool: 'pool-9' }, { event_id: 'event-2' }),
];

let warn: MockInstance<Logger['warn']>;
beforeEach(() => {
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

describe('what a lock would do', () => {
  it('counts the assigned duties and their referees, and lists the Impossible ones by key', async () => {
    const { service, supabase } = makeService(
      ROWS,
      [
        conflict('impossible', 'marc'),
        conflict('discouraged', 'paul'),
        conflict('impossible', 'lea'),
      ],
      { 'lea-row': OVER },
    );
    await expect(service.checkLock('event-1')).resolves.toEqual({
      duties: 3,
      referees: 2,
      impossible: [
        {
          ...conflict('impossible', 'marc'),
          key: 'pool-1|marc|table|fights_overlap:m-9',
          progress: 'waiting',
          toCome: true,
        },
        {
          ...conflict('impossible', 'lea'),
          key: 'pool-1|lea|table|fights_overlap:m-9',
          progress: 'over',
          toCome: false,
        },
      ],
    });
    expect(supabase.writes).toEqual([]);
    // Every page asks the same.
    const asked = (method: 'eq' | 'in') =>
      new Set(
        filtersFor(supabase.from, 'referee_assignments', method).map((f) => JSON.stringify(f)),
      );
    expect(new Set(selectsFor(supabase.from, 'referee_assignments'))).toEqual(
      new Set([
        'id, person_id, role, pool_id, match_id, matches ( pool_id, swiss_round_id, lice_id, status )',
      ]),
    );
    expect(asked('eq')).toEqual(new Set(['["event_id","event-1"]']));
    expect(asked('in')).toEqual(new Set(['["status",["assigned"]]']));
  });
});

it('an unlock would reopen the confirmed duties, and asks the checker nothing', async () => {
  const { service, supabase } = makeService(ROWS);
  await expect(service.checkUnlock('event-1')).resolves.toEqual({ duties: 1, referees: 1 });
  expect(supabase.writes).toEqual([]);
});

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

  it.each(['own', 'followers', 'message'] as const)(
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
