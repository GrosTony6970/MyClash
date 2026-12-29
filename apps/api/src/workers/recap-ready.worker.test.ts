/**
 * "Your recap is ready", once, at 09:00 on the day after the Event's last day, on the Event's own clock (rulings
 * 1906, 1913, 1914, 1925, 1928). The reads, the parts and the scheduler are the real ones; the database and the
 * queue are doubles. The Event is in New York and ended on Sunday 27 December: its Monday 09:00 is 14:00 UTC.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall, LOST } from '../common/testing/failing-call';
import {
  mockSupabase,
  queriedTables,
  selectsFor,
  type ChainResult,
  type SupabaseRow,
} from '../common/testing/supabase-chain';
import { RecapPartsService } from '../modules/recap/recap-parts.service';
import {
  boutRow,
  dutyRow,
  eventRow,
  onlySelected,
  OPEN,
  openTables,
  tournament,
} from '../modules/recap/recap.fixtures';
import {
  NotificationSchedulerService,
  type ScheduledNotificationJob,
} from './notification-scheduler.worker';
import { RECAP_READY_QUEUE, RECAP_READY_SWEEP, RecapReadyWorker } from './recap-ready.worker';

type Tables = ReturnType<typeof openTables>;

/** An instant of Monday 28 December, in UTC. */
const monday = (time: string) => new Date(`2026-12-28T${time}:00Z`);
const AT_0905 = monday('14:05');

const event = (over: SupabaseRow = {}) => ({
  ...eventRow({ status: 'completed', timezone: 'America/New_York' }),
  name: 'Open des Deux Rives',
  slug: 'open-des-deux-rives',
  ...over,
});

/** Somebody with an account and a roster row, who entered the longsword of an Event and fought `fought` bouts. */
function fighter(
  tables: Tables,
  name: string,
  { at = OPEN, status = 'checked_in', fought = 1 } = {},
) {
  const longsword = tournament(`t-of-${at}`, 'completed', eventRow({ id: at }));
  tables.persons.rows.push({
    id: `p-${name}`,
    event_id: at,
    claimed_by_user_id: `u-${name}`,
  });
  tables.registrations.rows.push({
    id: `r-${name}`,
    person_id: `p-${name}`,
    status,
    tournaments: longsword,
  });
  for (let n = 0; n < fought; n += 1)
    tables.matches.rows.push(boutRow(`m-${name}-${n}`, longsword, { red: `r-${name}` }));
}

/** An Event where nobody holds an account. */
function withNoAccount(tables: Tables) {
  tables.persons.rows = [];
  tables.global_persons.rows = [];
}

/** The queue as BullMQ keeps it: one job for each id, and a second one under a held id is ignored. */
function heldQueue() {
  const held = new Map<string, { data: ScheduledNotificationJob; failed: boolean }>();
  const queue = {
    getJob: vi.fn(async (id: string) => {
      const job = held.get(id);
      return (
        job && {
          data: job.data,
          isFailed: async () => job.failed,
          remove: async () => void held.delete(id),
        }
      );
    }),
    add: vi.fn(
      async (_name: string, data: ScheduledNotificationJob, { jobId }: { jobId: string }) => {
        if (!held.has(jobId)) held.set(jobId, { data, failed: false });
      },
    ),
  };
  return { held, queue, told: () => queue.add.mock.calls.map(([, data]) => data.userId) };
}

const addressOf = (userId: string) => `${userId}@example.com`;

function world(change: (tables: Tables) => void = () => undefined, of: SupabaseRow = event()) {
  const tables = openTables();
  tables.events.rows = [of];
  change(tables);
  const db = mockSupabase(tables, {
    account_emails: ({ p_user_ids: ids }): ChainResult => ({
      data: (ids as string[]).map((id) => ({ user_id: id, email: addressOf(id) })),
      error: null,
    }),
  });
  onlySelected(db.from);
  const { held, queue, told } = heldQueue();
  const own = { upsertJobScheduler: vi.fn(async () => undefined) };
  /** A worker as a new process builds it: nothing is in its memory. */
  const start = () =>
    new RecapReadyWorker(
      own as never,
      db as never,
      new RecapPartsService(db as never),
      new NotificationSchedulerService(queue as never, db as never),
    );
  return { db, held, queue, told, own, start, worker: start() };
}

/** A second Event that ended on the same day. */
const COAST = 'e-coast';
const two = (change: (tables: Tables) => void = () => undefined) =>
  world((tables) => {
    tables.events.rows.push(event({ id: COAST, name: 'Coupe du Rivage', slug: 'coupe-du-rivage' }));
    fighter(tables, 'zoe', { at: COAST });
    change(tables);
  });

let lines: { level: string; line: string }[];
const said = (level: string) => lines.filter((one) => one.level === level).map(({ line }) => line);

beforeEach(() => {
  lines = [];
  for (const level of ['log', 'warn', 'error'] as const)
    vi.spyOn(Logger.prototype, level).mockImplementation((line: unknown) => {
      lines.push({ level, line: String(line) });
    });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('when the message goes', () => {
  it.each([
    ['Monday 08:59 on the Event’s clock', monday('13:59'), []],
    ['09:00', monday('14:00'), ['u-lea']],
    ['11:59', monday('16:59'), ['u-lea']],
    ['12:00', monday('17:00'), []],
    ['12:05', monday('17:05'), []],
    ['Sunday 09:05, the last day itself', new Date('2026-12-27T14:05:00Z'), []],
    ['Tuesday 09:05', new Date('2026-12-29T14:05:00Z'), []],
  ])('%s', async (_, now, expected) => {
    const { worker, told } = world();
    expect(await worker.sweep(now)).toBe(expected.length);
    expect(told()).toEqual(expected);
  });

  it('goes once: not again an hour later, nor from a worker that started again', async () => {
    const { worker, start, told } = world((tables) => fighter(tables, 'tom'));
    await worker.sweep(AT_0905);
    expect(told()).toEqual(['u-lea', 'u-tom']);
    await worker.sweep(monday('15:05'));
    await start().sweep(monday('16:05'));
    expect(told()).toEqual(['u-lea', 'u-tom']);
  });

  it.each([
    ['the first clock of the world', 'Pacific/Kiritimati', new Date('2026-12-27T19:05:00Z')],
    ['the last one', 'Etc/GMT+12', monday('21:05')],
  ])('finds an Event on %s', async (_, timezone, now) => {
    const { worker, told } = world(undefined, event({ timezone }));
    await worker.sweep(now);
    expect(told()).toEqual(['u-lea']);
  });

  it('reads an unknown zone in the default one, and says so', async () => {
    const { worker, told } = world(undefined, event({ timezone: 'Mars/Olympus' }));
    await worker.sweep(monday('08:05'));
    expect(told()).toEqual(['u-lea']);
    expect(said('warn')).toEqual([
      `Event ${OPEN}: unknown time zone "Mars/Olympus"; days read in Europe/Paris`,
    ]);
  });

  it('runs hourly at :05, upserted by its id on every boot, and its job sweeps', async () => {
    const { worker, own, told } = world();
    await worker.onModuleInit();
    expect(RECAP_READY_QUEUE).toBe('recap-ready');
    expect(own.upsertJobScheduler).toHaveBeenCalledWith(
      'recap-ready-hourly',
      { pattern: '5 * * * *', tz: 'UTC' },
      { name: RECAP_READY_SWEEP, data: {} },
    );
    vi.useFakeTimers({ toFake: ['Date'], now: AT_0905 });
    await worker.process({} as never);
    expect(told()).toEqual(['u-lea']);
  });
});

describe('of which Events', () => {
  it.each([
    ['a standard one, archived already', { status: 'archived' }, ['u-lea']],
    ['a standard one put back in play', { status: 'running' }, ['u-lea']],
    ['a club night', { event_kind: 'club' }, []],
    ['a test Event', { event_kind: 'test' }, []],
    ['a draft', { status: 'draft' }, []],
  ])('%s', async (_, over, expected) => {
    const { worker, db, told } = world(undefined, event(over));
    await worker.sweep(AT_0905);
    expect(told()).toEqual(expected);
    // Of an Event that sends none, not even its people are read.
    expect(queriedTables(db.from).includes('persons')).toBe(expected.length > 0);
  });

  // One bout was never fought, and the Event completes by itself a day after the message (ruling 1986).
  it('one that nobody completed, with a Tournament left open: they are told all the same', async () => {
    const { worker, told } = world(
      (tables) => {
        tables.registrations.rows[0]!.tournaments = tournament('t-longsword', 'running');
      },
      event({ status: 'running' }),
    );
    await worker.sweep(AT_0905);
    expect(told()).toEqual(['u-lea']);
  });
});

describe('to whom', () => {
  it('one each: a referee with a profile alone too, and Léa once with her roster row and her profile', async () => {
    const { worker, told } = world((tables) => {
      tables.global_persons.rows.push({ id: 'gp-anna', claimed_by_user_id: 'u-anna' });
      tables.referee_assignments.rows.push(dutyRow('d-anna', 'gp-anna'));
    });
    await worker.sweep(AT_0905);
    expect(told()).toEqual(['u-lea', 'u-anna']);
  });

  it('not somebody disqualified, whatever else they did; somebody who withdrew, yes', async () => {
    const { worker, told } = world((tables) => {
      fighter(tables, 'hugo', { status: 'disqualified', fought: 3 });
      fighter(tables, 'paul', { status: 'withdrawn' });
    });
    await worker.sweep(AT_0905);
    expect(told()).toEqual(['u-lea', 'u-paul']);
  });

  it('not somebody who registered and did nothing (ruling 1910)', async () => {
    const { worker, told } = world((tables) => fighter(tables, 'iris', { fought: 0 }));
    await worker.sweep(AT_0905);
    expect(told()).toEqual(['u-lea']);
  });
});

describe('what the log says of a run', () => {
  it('each Event that was told of, with how many, and no account', async () => {
    await two((tables) => fighter(tables, 'tom')).worker.sweep(AT_0905);
    expect(said('log')).toEqual([
      `The recap of Event ${OPEN}: 2 notices asked for`,
      `The recap of Event ${COAST}: 1 notices asked for`,
    ]);
  });

  it('nothing when nobody is told', async () => {
    const { worker } = world(withNoAccount);
    await worker.sweep(AT_0905);
    await worker.sweep(monday('17:05'));
    expect(said('log')).toEqual([]);
  });
});

describe('the notice', () => {
  it('opens the recap page, names the Event, and carries the switch and the address', async () => {
    const { worker, db, queue } = world((tables) => fighter(tables, 'iris', { fought: 0 }));
    expect(await worker.sweep(AT_0905)).toBe(1);
    const title = 'Votre récap est prêt / Your recap is ready';
    expect(queue.add).toHaveBeenCalledExactlyOnceWith(
      'send',
      {
        kind: 'recap_ready',
        entityId: OPEN,
        userId: 'u-lea',
        title,
        body:
          'Open des Deux Rives en quelques cartes, à partager.' +
          ' / Open des Deux Rives in a few cards, ready to share.',
        emailSubject: title,
        url: '/me/events/open-des-deux-rives/recap',
        email: 'u-lea@example.com',
        preference: 'recap_ready',
      },
      expect.objectContaining({ jobId: `notification.recap_ready.${OPEN}.u-lea`, delay: 0 }),
    );
    // The addresses of the people told, and of nobody else.
    expect(db.rpc.mock.calls).toEqual([['account_emails', { p_user_ids: ['u-lea'] }]]);
    expect(selectsFor(db.from, 'events')[0]).toBe(
      'id, name, slug, status, event_kind, end_date, timezone',
    );
  });
});

describe('a failure', () => {
  it('of one Event leaves the other’s notices sent, fails the job, and the next hour tells the rest', async () => {
    const { worker, db, told } = two();
    const made = failCall(db.from, {
      table: 'persons',
      verb: 'select',
      columns: 'id, claimed_by_user_id',
    });
    await expect(worker.sweep(AT_0905)).rejects.toThrow(
      'The recap notices: 1 failed, the first with "the read of persons: connection_failure (08006)"',
    );
    expect(made()).toBe(true);
    expect(told()).toEqual(['u-zoe']);
    expect(said('error')).toContain(
      `The recap of Event ${OPEN}: nobody was told: the read of persons: connection_failure (08006)`,
    );
    await worker.sweep(monday('15:05'));
    expect(told()).toEqual(['u-zoe', 'u-lea']);
  });

  it('of the addresses of one Event queues nothing for it, and the next hour tells everybody, with an address', async () => {
    const { worker, db, queue, told } = two();
    db.rpc.mockResolvedValueOnce(LOST);
    await expect(worker.sweep(AT_0905)).rejects.toThrow(
      'The recap notices: 1 failed, the first with "the call of account_emails: connection_failure (08006)"',
    );
    expect(told()).toEqual(['u-zoe']);
    expect(said('error')).toContain(
      `The recap of Event ${OPEN}: nobody was told: the call of account_emails: connection_failure (08006)`,
    );
    await worker.sweep(monday('15:05'));
    expect(queue.add.mock.calls.map(([, { userId, email }]) => [userId, email])).toEqual([
      ['u-zoe', 'u-zoe@example.com'],
      ['u-lea', 'u-lea@example.com'],
    ]);
  });

  it('is not an account that has no address: a phone can still ring', async () => {
    const { worker, db, queue } = world();
    db.rpc.mockResolvedValueOnce({ data: [], error: null });
    expect(await worker.sweep(AT_0905)).toBe(1);
    expect(queue.add.mock.calls.map(([, { userId, email }]) => [userId, email])).toEqual([
      ['u-lea', null],
    ]);
  });

  it('of one person leaves the others told, and no line and no fault names the account', async () => {
    const { worker, queue, told } = world((tables) => fighter(tables, 'tom'));
    // A queue's own error names the job, whose id holds the account.
    queue.getJob.mockRejectedValueOnce(new Error('Missing lock for job x.u-lea'));
    const failed = await worker.sweep(AT_0905).catch((cause: unknown) => cause);
    expect(String(failed)).toContain('The recap notices: 1 failed, the first with "Error"');
    expect(told()).toEqual(['u-tom']);
    expect(said('error')).toEqual([`The recap of Event ${OPEN}: one person was not told: Error`]);
    await worker.sweep(monday('15:05'));
    expect(told()).toEqual(['u-tom', 'u-lea']);
  });

  it('of the read of the Events fails the job', async () => {
    const { worker, db, told } = world();
    failCall(db.from, { table: 'events', verb: 'select' });
    await expect(worker.sweep(AT_0905)).rejects.toThrow('the read of events: connection_failure');
    expect(told()).toEqual([]);
  });

  it('of the sending itself is tried again at the next hour of the window (ruling 1928)', async () => {
    const { worker, held, told } = world((tables) => fighter(tables, 'tom'));
    await worker.sweep(AT_0905);
    held.get(`notification.recap_ready.${OPEN}.u-lea`)!.failed = true;
    await worker.sweep(monday('15:05'));
    expect(told()).toEqual(['u-lea', 'u-tom', 'u-lea']);
  });
});
