/**
 * One day of a piste for the tests of "You are next" (rulings 1701 to 1708): the real schedulers, step, seam
 * and worker over one queue and one clock. The bouts and their Fighters are `alert-at-piste.fixtures.ts`'s.
 * Test-only.
 */
import { ConfigService } from '@nestjs/config';
import { vi } from 'vitest';
import { mockSupabase, type SupabaseRow, type TableSeed } from '../common/testing/supabase-chain';
import { MatchAlertRefresherService } from '../modules/notifications/match-alert-refresher.service';
import { at, boutRow, people } from './alert-at-piste.fixtures';
import { clockQueue, runTo } from './duty-move-notice.fixtures';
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

/** The followers have tests of their own. */
const NO_FOLLOWERS = { scheduleMatchStartingMany: async () => undefined };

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
  return { read, worker };
}

export function pisteDay(bouts: readonly SupabaseRow[], tables: Record<string, TableSeed> = {}) {
  const rows = bouts.map((row): SupabaseRow => ({ ...row }));
  const db = mockSupabase({
    matches: { rows },
    referee_assignments: { rows: [] },
    ...people(rows),
    ...tables,
  });
  const queue = clockQueue();
  const own = new NotificationSchedulerService(queue as never, db as never);
  const step = new NextOnPisteService(queue as never, db as never, own);
  const seam = new MatchAlertRefresherService(own, NO_FOLLOWERS as never, db as never, step);
  const { read, worker } = phones(db, queue);
  const bout = (id: string) => rows.find((row) => row['id'] === id)!;
  const until = (time: string) => runTo(at(time), queue, worker);
  /** At `time`, these rows are written, and the piste moves on. */
  const write = async (time: string, id: string, columns: SupabaseRow) => {
    await until(time);
    Object.assign(bout(id), columns);
    await step.tellNextOf([id]);
  };

  return {
    bout,
    db,
    queue,
    read,
    seam,
    step,
    until,
    write,
    /** The plan is saved at 08:00: every planned alert is queued. */
    plan: async () => {
      await until('08:00');
      await own.scheduleMatchStartingMany(rows.map((row) => String(row['id'])));
    },
    start: (time: string, id: string) =>
      write(time, id, { status: 'running', started_at: at(time) }),
    end: (time: string, id: string) => write(time, id, { status: 'completed' }),
    /** The organiser gives these bouts another time or piste: the seam every such write goes through. */
    move: async (time: string, to: Record<string, SupabaseRow>) => {
      await until(time);
      for (const [id, columns] of Object.entries(to)) Object.assign(bout(id), columns);
      await seam.refresh(Object.keys(to));
    },
    /** What one phone read, without the name. */
    readBy: (who: string) =>
      read.filter(([, name]) => name === who).map(([time, , words]) => [time, words]),
  };
}
