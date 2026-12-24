/**
 * One day of a piste for the tests of "You are next" (rulings 1701 to 1708): the real schedulers, step, seam
 * and worker over one queue and one clock. The bouts and their Fighters are `alert-at-piste.fixtures.ts`'s.
 * Test-only.
 */
import { ConfigService } from '@nestjs/config';
import { vi } from 'vitest';
import { mockSupabase, type SupabaseRow, type TableSeed } from '../common/testing/supabase-chain';
import { MatchAlertRefresherService } from '../modules/notifications/match-alert-refresher.service';
import { at, boutRow, type Follow, people } from './alert-at-piste.fixtures';
import { clockQueue, runTo } from './duty-move-notice.fixtures';
import { FollowNotificationSchedulerService } from './follow-notification-scheduler.worker';
import { NextOnPisteService } from './next-on-piste.service';
import {
  NotificationSchedulerService,
  NotificationSchedulerWorker,
} from './notification-scheduler.worker';

const HALL = new Intl.DateTimeFormat('en-GB', { timeStyle: 'medium', timeZone: 'Europe/Paris' });

/** Five bouts of Pool 4, ten minutes apart; Alice is the red Fighter of `m4`, at 11:00. */
export const MORNING = () => [
  boutRow('m1', '10:30'),
  boutRow('m2', '10:40'),
  boutRow('m3', '10:50'),
  boutRow('m4', '11:00'),
  boutRow('m5', '11:10'),
];

/** The same, bouts 1 and 2 fought already: the piste runs early. */
export const EARLY = () =>
  MORNING().map((row) =>
    row['id'] === 'm1' || row['id'] === 'm2'
      ? { ...row, status: 'completed', started_at: at('10:00') }
      : row,
  );

/** What each phone read: when, who (`m4-red`), and the English half; and the worker that rings them. */
function phones(db: ReturnType<typeof mockSupabase>, queue: ReturnType<typeof clockQueue>) {
  const read: Array<[time: string, who: string, words: string]> = [];
  const phone = {
    send: vi.fn(async ({ endpoint }: { endpoint: string }, { body }: { body: string }) => {
      read.push([HALL.format(Date.now()), endpoint.split('/').at(-1)!, body.split(' / ').at(-1)!]);
    }),
  };
  const worker = new NotificationSchedulerWorker(
    db as never,
    new ConfigService({}) as never,
    phone as never,
    { sendNotification: vi.fn() } as never,
    queue as never,
  );
  return { phone, read, worker };
}

/** The schedulers, the step and the seam, over one queue. */
function schedulers(db: ReturnType<typeof mockSupabase>, queue: ReturnType<typeof clockQueue>) {
  const own = new NotificationSchedulerService(queue as never, db as never);
  const followers = new FollowNotificationSchedulerService(queue as never, db as never);
  const step = new NextOnPisteService(queue as never, db as never, own, followers);
  // The seam waits for nobody: `settled` is the end of the steps it started.
  const steps: Array<Promise<void>> = [];
  const started = { movedOn: (...ids: string[]) => void steps.push(step.tellNextOf(ids)) };
  const seam = new MatchAlertRefresherService(own, followers, db as never, started as never);
  return { own, followers, step, seam, settled: () => Promise.all(steps) };
}

/** The rows of the day, which its tests change, and the database that reads them. */
function database(
  bouts: readonly SupabaseRow[],
  tables: Record<string, TableSeed>,
  follows: readonly Follow[],
) {
  const rows = bouts.map((row): SupabaseRow => ({ ...row }));
  const seed = { ...people(rows, follows), ...tables };
  const db = mockSupabase(
    { matches: { rows }, referee_assignments: { rows: [] }, ...seed },
    { account_emails: () => ({ data: [] }) },
  );
  return { rows, seed, db };
}

export function pisteDay(
  bouts: readonly SupabaseRow[],
  tables: Record<string, TableSeed> = {},
  follows: readonly Follow[] = [],
) {
  const { rows, seed, db } = database(bouts, tables, follows);
  const queue = clockQueue();
  const app = schedulers(db, queue);
  const sent = phones(db, queue);
  const bout = (id: string) => rows.find((row) => row['id'] === id)!;
  const until = (time: string) => runTo(at(time), queue, sent.worker);
  /** At `time`, these rows are written, and the piste moves on. */
  const write = async (time: string, id: string, columns: SupabaseRow) => {
    await until(time);
    Object.assign(bout(id), columns);
    await app.step.tellNextOf([id]);
  };

  return {
    ...app,
    ...sent,
    bout,
    db,
    /** The saved follows: a test changes them as the day goes. */
    follows: (seed['follows'] as { rows: SupabaseRow[] }).rows,
    queue,
    until,
    write,
    /** The plan is saved at 08:00: every planned alert is queued. */
    plan: async () => {
      await until('08:00');
      const ids = rows.map((row) => String(row['id']));
      await app.own.scheduleMatchStartingMany(ids);
      await app.followers.scheduleMatchStartingMany(ids);
    },
    start: (time: string, id: string) =>
      write(time, id, { status: 'running', started_at: at(time) }),
    end: (time: string, id: string, how: SupabaseRow = {}) =>
      write(time, id, { status: 'completed', ended_at: at(time), ...how }),
    /** The organiser gives these bouts another time or piste: the seam every such write goes through. */
    move: async (time: string, to: Record<string, SupabaseRow>) => {
      await until(time);
      for (const [id, columns] of Object.entries(to)) Object.assign(bout(id), columns);
      await app.seam.refresh(Object.keys(to));
      await app.settled();
    },
    readBy: (who: string) =>
      sent.read.filter(([, name]) => name === who).map(([time, , words]) => [time, words]),
  };
}
