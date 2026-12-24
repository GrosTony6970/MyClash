/**
 * One day of an Event for the tests of the "your duty moved" message (ruling 1073): the real scheduler, seam
 * and worker over one queue and one clock. Test-only.
 *
 * Paul referees Pool 3, ten bouts from 10:30, one every twelve minutes; Zoé referees Pool 5, two bouts from
 * 14:00. Each has an account and a phone. The hours are the Event's own, in Paris unless the test says otherwise.
 */
import { ConfigService } from '@nestjs/config';
import { vi } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../common/testing/supabase-chain';
import { MatchAlertRefresherService } from '../modules/notifications/match-alert-refresher.service';
import { NextOnPisteService } from './next-on-piste.service';
import {
  NotificationSchedulerService,
  NotificationSchedulerWorker,
  type ScheduledNotificationJob,
} from './notification-scheduler.worker';

export interface QueuedJob {
  data: ScheduledNotificationJob;
  dueAt: number;
  timestamp: number;
  finishedOn?: number;
  returnvalue?: unknown;
}

/** A queue as BullMQ is: one job an id, an add under a held id ignored, a job that fired kept with its answer. */
export function clockQueue() {
  const jobs = new Map<string, QueuedJob>();
  const handle = (id: string) => {
    const job = jobs.get(id);
    return (
      job && {
        id,
        ...job,
        delay: job.dueAt - job.timestamp,
        remove: async () => void jobs.delete(id),
        updateData: async (data: ScheduledNotificationJob) => void (job.data = data),
      }
    );
  };
  const add = async (
    _name: string,
    data: ScheduledNotificationJob,
    opts: { jobId: string; delay: number },
  ) => {
    if (jobs.has(opts.jobId)) return;
    // Through JSON, as Redis holds it.
    const stored = JSON.parse(JSON.stringify(data)) as ScheduledNotificationJob;
    jobs.set(opts.jobId, { data: stored, dueAt: Date.now() + opts.delay, timestamp: Date.now() });
  };
  return { jobs, handle, add: vi.fn(add), getJob: vi.fn(async (id: string) => handle(id)) };
}

const DAY = '2026-05-02';
/** An hour of the Event's day in Paris, or a whole instant as it is. */
export const at = (time: string): string => (time.length === 5 ? `${DAY}T${time}:00+02:00` : time);

export const PUBLIC = {
  name: 'Longsword Open',
  weapon: 'longsword',
  status: 'published',
  events: { status: 'published', event_kind: 'standard' },
};

/** A bout as `matches` holds it, with its embeds. */
export function boutRow(id: string, time: string | null, on: SupabaseRow = {}): SupabaseRow {
  return {
    id,
    pool_id: null,
    swiss_round_id: null,
    lice_id: 'lice-1',
    phase_id: 'phase-1',
    scheduled_at: time && at(time),
    planned_duration_override_minutes: null,
    status: 'scheduled',
    match_number_label: id,
    red_registration_id: null,
    blue_registration_id: null,
    pools: null,
    bracket_slots: null,
    swiss_rounds: null,
    phases: { config_json: null, tournaments: PUBLIC },
    ...on,
  };
}

/** A locked duty with its embeds: on a whole Pool, or on one bout. */
export function dutyRow(id: string, profile: string, on: SupabaseRow): SupabaseRow {
  return {
    id,
    person_id: profile,
    event_id: 'event-1',
    role: 'table',
    status: 'confirmed',
    pool_id: null,
    match_id: null,
    events: { status: 'published', timezone: 'Europe/Paris' },
    pools: null,
    matches: null,
    ...on,
  };
}
export const poolOf = (name: string, tournament: object = PUBLIC) => ({
  name,
  phases: { tournaments: tournament },
});

const twoDigits = (n: number) => String(n).padStart(2, '0');
/** Bouts 1 to 10 of Pool 3, from 10:30. */
const POOL_3 = Array.from({ length: 10 }, (_, n) => {
  const minutes = 10 * 60 + 30 + n * 12;
  const time = `${twoDigits(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`;
  return boutRow(`b${n + 1}`, time, { pool_id: 'pool-3' });
});

/** The accounts: Paul's and Zoé's profiles, their switches, and one phone each. */
const accounts = () => ({
  people: [
    { id: 'gp-paul', claimed_by_user_id: 'u-paul' },
    { id: 'gp-zoe', claimed_by_user_id: 'u-zoe' },
  ] as SupabaseRow[],
  switches: [] as SupabaseRow[],
  phones: ['Paul', 'Zoé'].map((who) => ({
    user_id: who === 'Paul' ? 'u-paul' : 'u-zoe',
    endpoint: who,
    p256dh_key: 'k',
    auth_key: 'a',
  })) as SupabaseRow[],
});

const databaseOf = (
  bouts: SupabaseRow[],
  duties: SupabaseRow[],
  { people, switches, phones }: ReturnType<typeof accounts>,
) =>
  mockSupabase(
    {
      matches: { rows: bouts },
      referee_assignments: { rows: duties },
      global_persons: { rows: people },
      notification_preferences: { rows: switches },
      referee_skills: { rows: [{ id: 'table', name: 'Table', color: 'purple' }] },
      push_subscriptions: { rows: phones },
    },
    {
      account_emails: ({ p_user_ids: ids }) => ({
        data: (ids as string[]).map((id) => ({ user_id: id, email: `${id}@example.test` })),
      }),
    },
  );

/** The worker, and what each reader got: when, who, and the English half. */
function delivery(db: ReturnType<typeof mockSupabase>, queue: ReturnType<typeof clockQueue>) {
  const read: Array<[time: string, who: string, words: string]> = [];
  const note = (who: string, body: string) => {
    const hour = new Intl.DateTimeFormat('en-GB', { timeStyle: 'short', timeZone: 'Europe/Paris' });
    read.push([hour.format(Date.now()), who, body.split(' / ').at(-1)!]);
  };
  const phone = {
    send: vi.fn(async ({ endpoint }: { endpoint: string }, { body }: { body: string }) =>
      note(endpoint, body),
    ),
  };
  const mail = {
    sendNotification: vi.fn(async ({ to, body }: { to: string; body: string }) => note(to, body)),
  };
  const config = new ConfigService({});
  const worker = new NotificationSchedulerWorker(
    db as never,
    config as never,
    phone as never,
    mail as never,
    queue as never,
  );
  return { read, phone, mail, worker };
}

/** The clock goes to `time`, and every job due on the way fires at its own minute. */
export async function runTo(
  time: string,
  queue: ReturnType<typeof clockQueue>,
  worker: NotificationSchedulerWorker,
) {
  const end = Date.parse(at(time));
  for (;;) {
    const [due] = [...queue.jobs.entries()]
      .filter(([, job]) => !job.finishedOn && job.dueAt <= end)
      .sort(([, one], [, other]) => one.dueAt - other.dueAt);
    if (!due) break;
    const [id, job] = due;
    vi.setSystemTime(Math.max(job.dueAt, Date.now()));
    job.returnvalue = await worker.process(queue.handle(id) as never).catch(() => undefined);
    job.finishedOn = Date.now();
  }
  vi.setSystemTime(end);
}

const DUTIES = () => [
  dutyRow('paul-3', 'gp-paul', { pool_id: 'pool-3', pools: poolOf('Pool 3') }),
  dutyRow('zoe-5', 'gp-zoe', { pool_id: 'pool-5', pools: poolOf('Pool 5') }),
];

export function refereeDay(duties: SupabaseRow[] = DUTIES(), moreBouts: SupabaseRow[] = []) {
  const bouts = [
    ...POOL_3.map((row) => ({ ...row })),
    boutRow('c1', '14:00', { pool_id: 'pool-5' }),
    boutRow('c2', '14:12', { pool_id: 'pool-5' }),
    ...moreBouts,
  ];
  const held = accounts();
  const db = databaseOf(bouts, duties, held);
  const queue = clockQueue();
  const own = new NotificationSchedulerService(queue as never, db as never);
  const followers = {
    scheduleMatchStartingMany: vi.fn(async () => undefined),
    scheduleRefereeDutiesStarting: vi.fn(async () => undefined),
    followersOfBout: vi.fn(async () => []),
    followersOfDuties: vi.fn(async () => []),
  };
  const seam = new MatchAlertRefresherService(
    own,
    followers as never,
    db as never,
    new NextOnPisteService(queue as never, db as never, own, followers as never),
  );
  const sent = delivery(db, queue);
  const until = (time: string) => runTo(time, queue, sent.worker);
  const bout = (id: string) => bouts.find((row) => row['id'] === id)!;

  /** At `time`, these bouts get another start, and their write asks the seam. */
  async function move(time: string, to: Record<string, string | null>) {
    await until(time);
    for (const [id, start] of Object.entries(to)) bout(id)['scheduled_at'] = start && at(start);
    await seam.refresh(Object.keys(to));
  }
  /**
   * The lock, as far as the messages that a duty moved and the alerts go, in `RefereeLockService.tell`'s order.
   * Its lock message is not this day's: it names no time, and goes beside these (ruling K3b).
   */
  async function lock(time: string) {
    await until(time);
    for (const row of duties) row['status'] = 'confirmed';
    for (const row of duties) {
      const id = String(row['id']);
      await own.scheduleRefereeAssignmentMoved(id);
      await own.scheduleRefereeAssignmentStarting(id);
    }
  }
  return { ...held, ...sent, bout, bouts, db, duties, followers, lock, move, queue, seam, until };
}

/** The bouts from `first` to `last`, one every twelve minutes from `hh:mm`. */
export function from(first: string, count: number, time: string): Record<string, string> {
  const [letter, n] = [first[0]!, Number(first.slice(1))];
  const [h, m] = time.split(':').map(Number) as [number, number];
  return Object.fromEntries(
    Array.from({ length: count }, (_, k) => {
      const minutes = h * 60 + m + k * 12;
      return [
        `${letter}${n + k}`,
        `${twoDigits(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`,
      ];
    }),
  );
}
