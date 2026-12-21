/**
 * The two "starting soon" of a referee duty, his own and his followers', and the bouts of the duty: the
 * two families are asked the same questions over the same rows, so that neither forgets one.
 *
 * It is 9:55. Paul referees bouts of Pool 9 at the table, one row per bout, and Nina follows him. The
 * queue holds what each test says; a removed job is gone, and an add under an id still held is ignored.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../common/testing/supabase-chain';
import type { HeldAlert } from './duty-alert-rings';
import { holdingQueue } from './follow-notification-scheduler.apply.fixtures';
import { FollowNotificationSchedulerService } from './follow-notification-scheduler.worker';
import { NotificationSchedulerService } from './notification-scheduler.worker';

const at = (hhmm: string) => `2026-05-02T${hhmm}:00.000Z`;
const NOW = new Date(at('09:55'));

interface Bout {
  id: string;
  at: string | null;
  status?: string;
}
/** A bout of Pool 9, as the reads of the bouts and as the embed of a duty give it. */
const matchRow = ({ id, at: time, status = 'scheduled' }: Bout) => ({
  id,
  pool_id: 'pool-9',
  swiss_round_id: null,
  lice_id: 'lice-1',
  phase_id: 'phase-1',
  scheduled_at: time && at(time),
  planned_duration_override_minutes: null,
  status,
  match_number_label: `L1-P9-${id}`,
  phases: { config_json: null, tournaments: { weapon: 'longsword' } },
  pools: { sort_order: 8 },
  lices: { name: 'Lice 1' },
});
/** Paul's row on one bout, or on the whole Pool. */
const duty = (id: string, bout: Bout | null): SupabaseRow => ({
  id,
  person_id: 'gp-paul',
  event_id: 'event-1',
  role: 'arbitre_table',
  status: 'confirmed',
  pool_id: bout ? null : 'pool-9',
  match_id: bout?.id ?? null,
  matches: bout && matchRow(bout),
});

const FAMILIES = ['own', 'followers'] as const;
type Family = (typeof FAMILIES)[number];

/** One family's scheduler over these bouts and rows, asked by one row, as the lock asks. */
function setup(
  family: Family,
  bouts: readonly Bout[],
  rows: readonly SupabaseRow[],
  held: Record<string, HeldAlert> = {},
) {
  const removed: string[] = [];
  const queue = holdingQueue(held, removed);
  const db = mockSupabase({
    matches: { rows: bouts.map(matchRow) },
    referee_assignments: { rows: [...rows] },
    global_persons: {
      rows: [{ id: 'gp-paul', claimed_by_user_id: 'u-paul', display_name: 'Paul Roux' }],
    },
    persons: { rows: [{ id: 'paul', global_person_id: 'gp-paul', event_id: 'event-1' }] },
    follows: {
      rows: [
        {
          followed_person_id: 'paul',
          follower_user_id: 'nina',
          notify_match_start: true,
          notify_referee_start: true,
          notify_workshop_start: true,
        },
      ],
    },
    directory_follows: { rows: [] },
    notification_preferences: { rows: [] },
    referee_skills: { rows: [{ id: 'arbitre_table', name: 'Table', color: 'purple' }] },
  });
  const own = new NotificationSchedulerService(queue as never, db as never);
  const followers = new FollowNotificationSchedulerService(queue as never, db as never);
  const ask = (now = NOW) =>
    family === 'own'
      ? own.scheduleRefereeAssignmentStarting(String(rows[0]!['id']), now)
      : followers.scheduleRefereeStarting(String(rows[0]!['id']), now);
  const waits = () =>
    [...queue.jobs.values()].filter((job) => !job.finishedOn).map((job) => job.data) as Array<{
      startsAt: string;
      body: string;
      entityId: string;
    }>;
  return { ask, waits, removed, queue };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each(FAMILIES)('the bout an alert names (%s)', (family) => {
  it('is the one left, never a voided one with a lower row id', async () => {
    const voided = { id: 'M01', at: '10:00', status: 'voided' };
    const left = { id: 'M02', at: '10:20' };
    const { ask, waits } = setup(family, [voided, left], [duty('r-1', voided), duty('r-2', left)]);
    await ask();
    expect(waits()).toEqual([expect.objectContaining({ entityId: 'r-2', startsAt: at('10:20') })]);
    expect(waits()[0]!.body).toContain('LSW-P9-M02');
  });
});
