/**
 * Piste 2 of an Event in Paris on 2 May 2026 (10:00 there is 08:00Z), for the tests of the alerts that read
 * a piste. Test-only: imported by tests and nothing else. Every name and address is invented.
 *
 * `boutRow('m3', '10:45')` is a bout of Pool 4 that waits, planned at 10:45, between two Fighters of its
 * own: `reg-m3-red` and `reg-m3-blue`, roster rows `p-m3-red` and `p-m3-blue`, accounts `u-m3-red` and
 * `u-m3-blue`.
 */
import { ConfigService } from '@nestjs/config';
import { vi } from 'vitest';
import { mockSupabase, type SupabaseRow, type TableSeed } from '../common/testing/supabase-chain';
import {
  NotificationSchedulerWorker,
  type ScheduledNotificationJob,
} from './notification-scheduler.worker';

/** An instant of the day, by the clock of the hall; `24:05` is 00:05 of the next one. */
export const at = (time: string): string => {
  const [hours = 0, minutes = 0, seconds = 0] = time.split(':').map(Number);
  const midnight = Date.parse('2026-05-02T00:00:00+02:00');
  return new Date(midnight + ((hours * 60 + minutes) * 60 + seconds) * 1000).toISOString();
};

export const PUBLIC = { weapon: 'longsword', status: 'running', events: { status: 'running' } };

export function boutRow(id: string, time: string | null, row: SupabaseRow = {}): SupabaseRow {
  const status = (row['status'] as string | undefined) ?? 'scheduled';
  return {
    id,
    status,
    scheduled_at: time && at(time),
    // As the clock writes it: with the Start, and never otherwise.
    started_at: status === 'scheduled' || !time ? null : at(time),
    ended_at: status === 'completed' && time ? at(time) : null,
    end_reason: null,
    match_number_label: `L1-PD-M${id.replace(/\D/g, '').padStart(2, '0')}`,
    red_registration_id: `reg-${id}-red`,
    blue_registration_id: `reg-${id}-blue`,
    lice_id: 'piste-2',
    lices: { name: 'Piste 2', events: { timezone: 'Europe/Paris' } },
    phases: { config_json: {}, tournaments: PUBLIC },
    pools: { sort_order: 3 },
    bracket_slots: null,
    swiss_rounds: null,
    ...row,
  };
}

/** Who follows whom: `['marc', 'm4-red']`. */
export type Follow = [follower: string, fighter: string];

/**
 * The two Fighters of each bout, each with an account and a phone, and who follows them. `m4-red` is called
 * "Alice m4-red"; every other Fighter "Ana".
 */
export function people(
  bouts: readonly SupabaseRow[],
  follows: readonly Follow[] = [],
): Record<string, TableSeed> {
  const who = bouts.flatMap(({ id }) => [`${id}-red`, `${id}-blue`]);
  const phones = [...new Set([...who, ...follows.map(([follower]) => follower)])];
  return {
    registrations: {
      rows: who.map((name) => ({
        id: `reg-${name}`,
        person_id: `p-${name}`,
        persons: { given_name: name === 'm4-red' ? 'Alice' : 'Ana', family_name: name },
      })),
    },
    persons: { rows: who.map((name) => ({ id: `p-${name}`, claimed_by_user_id: `u-${name}` })) },
    follows: {
      rows: follows.map(([follower, fighter]) => ({
        id: `${follower}-${fighter}`,
        follower_user_id: `u-${follower}`,
        followed_person_id: `p-${fighter}`,
        notify_match_start: true,
      })),
    },
    notification_preferences: { rows: [] },
    push_subscriptions: {
      rows: phones.map((name) => ({
        id: `sub-${name}`,
        user_id: `u-${name}`,
        endpoint: `https://push.example/${name}`,
        p256dh_key: 'k',
        auth_key: 'a',
      })),
    },
  };
}

/** Alice's planned alert, as `scheduleMatchStartingMany` queues it: she is the red Fighter of m4, at 11:00. */
export const ALICE = 'u-m4-red';
export const plannedAlert = (
  over: Partial<ScheduledNotificationJob> = {},
): ScheduledNotificationJob => ({
  kind: 'match_starting',
  entityId: 'm4',
  userId: ALICE,
  title: 'Combat imminent / Match starting soon',
  body: 'As queued.',
  url: '/notifications',
  startsAt: at('11:00'),
  ...over,
});

/** The worker's turn on one job: what rang, what it answered, and what it left on the job. */
export async function fire(
  bouts: readonly SupabaseRow[],
  job: ScheduledNotificationJob = plannedAlert(),
  tables: Record<string, TableSeed> = {},
) {
  const db = mockSupabase({ matches: { rows: [...bouts] }, ...people(bouts), ...tables });
  const sender = { send: vi.fn() };
  const updateData = vi.fn();
  const worker = new NotificationSchedulerWorker(
    db as never,
    new ConfigService({}) as never,
    sender as never,
    { sendNotification: vi.fn() } as never,
    { getJob: vi.fn().mockResolvedValue(null) } as never,
  );
  const answer = worker.process({ id: 'job-1', data: job, updateData } as never);
  const rang = () =>
    sender.send.mock.calls.map((call) => call[1] as { title: string; body: string });
  return { db, answer, rang, updateData };
}
